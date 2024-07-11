import request from 'supertest';
import { beforeEach, describe, expect, it } from 'vitest';
import { generatePatients } from '../src/core/seed.js';
import { createApp } from '../src/server/app.js';
import { fixedClock } from '../src/server/clock.js';
import { MemoryCheckpointRepo, MemoryPatientRepo } from '../src/server/repo/memory.js';
import { goldenV1, goldenV4 } from './fixtures/golden.js';

const clock = fixedClock('2026-01-15T09:00:00.000Z');
let patients: MemoryPatientRepo;
let checkpoints: MemoryCheckpointRepo;

const makeApp = (readRepair = false) =>
  createApp({ repos: { patients, checkpoints }, clock, readRepair });

beforeEach(async () => {
  patients = new MemoryPatientRepo();
  checkpoints = new MemoryCheckpointRepo();
  await patients.insertMany(generatePatients());
});

const newerId = async () =>
  (await patients.scanAfter(null, 2000)).find((d) => d.schemaVersion === 5)!._id;

describe('GET /api/patients/:id', () => {
  beforeEach(() => patients.insertMany([goldenV1]));

  it('upcasts an old document on read without writing it back', async () => {
    const res = await request(makeApp()).get('/api/patients/pt-golden');
    expect(res.status).toBe(200);
    expect(res.body).toEqual(goldenV4);
    expect(res.headers.etag).toBe('"3"');
    expect((await patients.get('pt-golden'))?.schemaVersion).toBeUndefined();
  });

  it('answers 404 for an unknown id', async () => {
    expect((await request(makeApp()).get('/api/patients/nope')).status).toBe(404);
  });

  it('answers 409 schema_from_newer_app for a v5 document', async () => {
    const res = await request(makeApp()).get(`/api/patients/${await newerId()}`);
    expect(res.status).toBe(409);
    expect(res.body).toEqual({ error: 'schema_from_newer_app', schemaVersion: 5 });
  });

  it('answers 422 for a document that fails its own schema', async () => {
    await patients.insertMany([{ _id: 'pt-bad', _rev: 1, schemaVersion: 3, name: 'x' }]);
    expect((await request(makeApp()).get('/api/patients/pt-bad')).status).toBe(422);
  });

  it('read-repair writes the upcast document back and bumps the revision', async () => {
    const res = await request(makeApp(true)).get('/api/patients/pt-golden');
    expect(res.headers.etag).toBe('"4"');
    expect(await patients.get('pt-golden')).toMatchObject({ schemaVersion: 4, _rev: 4 });
  });
});

describe('PATCH /api/patients/:id', () => {
  beforeEach(() => patients.insertMany([goldenV1]));

  it('updates fields, writes the V4 shape and returns the new ETag', async () => {
    const res = await request(makeApp())
      .patch('/api/patients/pt-golden')
      .set('If-Match', '"3"')
      .send({ weightKg: 12.4, owner: { phone: '07700 900999' } });
    expect(res.status).toBe(200);
    expect(res.headers.etag).toBe('"4"');
    expect(res.body).toMatchObject({
      weightKg: 12.4,
      owner: { name: 'Alex Ashdown', phone: '07700 900999' },
      schemaVersion: 4,
    });
    expect(await patients.get('pt-golden')).toMatchObject({ schemaVersion: 4, _rev: 4 });
  });

  it('answers 412 for a stale If-Match and changes nothing', async () => {
    const res = await request(makeApp())
      .patch('/api/patients/pt-golden')
      .set('If-Match', '"2"')
      .send({ name: 'Nope' });
    expect(res.status).toBe(412);
    expect((await patients.get('pt-golden'))?.name).toBe('Rex');
  });

  it('answers 428 without If-Match', async () => {
    const res = await request(makeApp()).patch('/api/patients/pt-golden').send({ name: 'x' });
    expect(res.status).toBe(428);
  });

  it('answers 400 for an unknown field or malformed JSON', async () => {
    const bad = await request(makeApp())
      .patch('/api/patients/pt-golden')
      .set('If-Match', '"3"')
      .send({ species: 'cat' });
    expect(bad.status).toBe(400);
    const broken = await request(makeApp())
      .patch('/api/patients/pt-golden')
      .set('If-Match', '"3"')
      .set('Content-Type', 'application/json')
      .send('{nope');
    expect(broken.status).toBe(400);
  });

  it('refuses to patch a document from a newer app', async () => {
    const id = await newerId();
    const res = await request(makeApp())
      .patch(`/api/patients/${id}`)
      .set('If-Match', '"1"')
      .send({ name: 'Nope' });
    expect(res.status).toBe(409);
    expect(res.body.error).toBe('schema_from_newer_app');
    expect((await patients.get(id))?.name).not.toBe('Nope');
  });

  it('answers 404 for an unknown id', async () => {
    const res = await request(makeApp())
      .patch('/api/patients/nope')
      .set('If-Match', '"1"')
      .send({});
    expect(res.status).toBe(404);
  });
});

describe('admin endpoints', () => {
  it('schema-stats counts sum to 1,200', async () => {
    const res = await request(makeApp()).get('/api/admin/schema-stats');
    const sum = Object.values(res.body.counts as Record<string, number>).reduce((a, b) => a + b, 0);
    expect(sum).toBe(1200);
    expect(res.body.total).toBe(1200);
    expect(res.body.counts['5']).toBe(6);
  });

  it('runs one batch and reports status with the checkpoint', async () => {
    const app = makeApp();
    const run = await request(app)
      .post('/api/admin/migrations/run')
      .send({ batchSize: 100, maxBatches: 1 });
    expect(run.status).toBe(200);
    expect(run.body.batches).toHaveLength(1);
    expect(run.body.checkpoint.lastId).toBe('pt-0100');
    expect(run.body.counts['4']).toBeGreaterThan(14);
    const status = await request(app).get('/api/admin/migrations/status');
    expect(status.body.checkpoint.lastId).toBe('pt-0100');
    expect(status.body.checkpoint.updatedAt).toBe('2026-01-15T09:00:00.000Z');
  });

  it('migrates everything and reports skippedNewer 6', async () => {
    const app = makeApp();
    await request(app).post('/api/admin/migrations/run').send({ batchSize: 100, maxBatches: 50 });
    const status = await request(app).get('/api/admin/migrations/status');
    expect(status.body.counts).toEqual({ 4: 1194, 5: 6 });
    expect(status.body.checkpoint.skippedNewer).toBe(6);
  });

  it('rejects an invalid run body', async () => {
    const res = await request(makeApp())
      .post('/api/admin/migrations/run')
      .send({ batchSize: 0, maxBatches: 1 });
    expect(res.status).toBe(400);
  });

  it('caps one run at 500 documents per batch and 100 batches', async () => {
    const post = (body: object) => request(makeApp()).post('/api/admin/migrations/run').send(body);
    expect((await post({ batchSize: 501, maxBatches: 1 })).status).toBe(400);
    expect((await post({ batchSize: 100, maxBatches: 101 })).status).toBe(400);
    expect((await post({ batchSize: 500, maxBatches: 100 })).status).toBe(200);
  });
});

describe('POST /api/admin/migrations/run overlap', () => {
  it('answers 409 migration_in_progress while another run is active', async () => {
    let release!: () => void;
    const gate = new Promise<void>((r) => (release = r));
    let entered!: () => void;
    const inside = new Promise<void>((r) => (entered = r));
    const app = createApp({
      repos: { patients, checkpoints },
      clock,
      migratorHooks: {
        async beforeCheckpoint() {
          entered();
          await gate;
        },
      },
    });
    const body = { batchSize: 100, maxBatches: 1 };
    const first = request(app)
      .post('/api/admin/migrations/run')
      .send(body)
      .then((r) => r);
    await inside;
    const second = await request(app).post('/api/admin/migrations/run').send(body);
    expect(second.status).toBe(409);
    expect(second.body).toEqual({ error: 'migration_in_progress' });
    release();
    expect((await first).status).toBe(200);
    expect((await request(app).post('/api/admin/migrations/run').send(body)).status).toBe(200);
  });
});
