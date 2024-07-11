import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { generatePatients } from '../src/core/seed.js';
import type { RawPatient } from '../src/core/schemas/index.js';
import { createApp } from '../src/server/app.js';
import { fixedClock } from '../src/server/clock.js';
import { MigrationInProgressError, Migrator, type BatchReport } from '../src/server/migrator.js';
import { MemoryCheckpointRepo, MemoryPatientRepo } from '../src/server/repo/memory.js';

const clock = fixedClock('2026-01-15T09:00:00.000Z');

async function seeded(docs: RawPatient[] = generatePatients()) {
  const patients = new MemoryPatientRepo();
  const checkpoints = new MemoryCheckpointRepo();
  await patients.insertMany(docs);
  return { patients, checkpoints };
}

const below4 = (counts: Record<number, number>) =>
  Object.entries(counts)
    .filter(([v]) => Number(v) < 4)
    .reduce((s, [, n]) => s + n, 0);

class Crash extends Error {}

describe('migrator', () => {
  it('counts a document deleted between read and retry, so outcomes sum to scanned', async () => {
    const { patients, checkpoints } = await seeded(generatePatients().slice(0, 20));
    const victim = (await patients.scanAfter(null, 20)).find((d) => (d.schemaVersion ?? 1) < 4)!;
    let deleted = false;
    const vanishing = Object.create(patients) as MemoryPatientRepo;
    vanishing.get = async (id: string) => (deleted && id === victim._id ? null : patients.get(id));
    const migrator = new Migrator(
      { patients: vanishing, checkpoints, clock },
      {
        async beforeWrite(doc) {
          if (doc._id !== victim._id || deleted) return;
          deleted = true; // a concurrent edit bumps _rev, then the document is gone on re-read
          await patients.replaceIf(doc._id, doc._rev, doc);
        },
      },
    );
    const { batches } = await migrator.run({ batchSize: 20, maxBatches: 1 });
    const b = batches[0]!;
    expect(b.conflicts).toBe(1);
    expect(b.written + b.unchanged + b.skippedNewer + b.failed).toBe(b.scanned);
  });

  it('refuses an overlapping run, keeps the checkpoint monotonic and allows the next run', async () => {
    const { patients, checkpoints } = await seeded();
    let release!: () => void;
    const gate = new Promise<void>((r) => (release = r));
    let entered!: () => void;
    const inside = new Promise<void>((r) => (entered = r));
    const migrator = new Migrator(
      { patients, checkpoints, clock },
      {
        async beforeCheckpoint() {
          entered();
          await gate;
        },
      },
    );
    const first = migrator.run({ batchSize: 100, maxBatches: 2 });
    await inside;
    await expect(migrator.run({ batchSize: 100, maxBatches: 2 })).rejects.toBeInstanceOf(
      MigrationInProgressError,
    );
    release();
    const result = await first;
    expect(result.checkpoint).toMatchObject({ batches: 2, scanned: 200 });
    expect((await checkpoints.load())?.scanned).toBe(200);
    const next = await migrator.run({ batchSize: 100, maxBatches: 1 });
    expect(next.checkpoint.scanned).toBe(300);
  });

  it('migrates everything in batches of 100 and skips the 6 newer documents', async () => {
    const { patients, checkpoints } = await seeded();
    const result = await new Migrator({ patients, checkpoints, clock }).run({
      batchSize: 100,
      maxBatches: 100,
    });
    expect(result.batches).toHaveLength(12);
    expect(result.done).toBe(true);
    expect(await patients.countByVersion()).toEqual({ 4: 1194, 5: 6 });
    expect(result.checkpoint.skippedNewer).toBe(6);
    expect(result.checkpoint.lastId).toBe('pt-1200');
  });

  it('stops after maxBatches and reports not done', async () => {
    const { patients, checkpoints } = await seeded();
    const result = await new Migrator({ patients, checkpoints, clock }).run({
      batchSize: 100,
      maxBatches: 2,
    });
    expect(result.batches.map((b) => b.index)).toEqual([1, 2]);
    expect(result.done).toBe(false);
    expect(result.checkpoint.lastId).toBe('pt-0200');
  });

  it('converges after a crash between batches: writes equal documents that needed migrating', async () => {
    const { patients, checkpoints } = await seeded();
    const needed = below4(await patients.countByVersion());
    const crashing = new Migrator(
      { patients, checkpoints, clock },
      {
        afterBatch(r: BatchReport) {
          if (r.index === 4) throw new Crash();
        },
      },
    );
    await expect(crashing.run({ batchSize: 100, maxBatches: 100 })).rejects.toBeInstanceOf(Crash);
    expect((await checkpoints.load())?.lastId).toBe('pt-0400');

    await new Migrator({ patients, checkpoints, clock }).run({ batchSize: 100, maxBatches: 100 });
    expect(await patients.countByVersion()).toEqual({ 4: 1194, 5: 6 });
    expect(patients.writes).toBe(needed);
    expect((await checkpoints.load())?.lastId).toBe('pt-1200');
  });

  it('converges after a crash between a batch and its checkpoint, without rewriting', async () => {
    const { patients, checkpoints } = await seeded();
    const needed = below4(await patients.countByVersion());
    const crashing = new Migrator(
      { patients, checkpoints, clock },
      {
        beforeCheckpoint(r: BatchReport) {
          if (r.index === 3) throw new Crash();
        },
      },
    );
    await expect(crashing.run({ batchSize: 100, maxBatches: 100 })).rejects.toBeInstanceOf(Crash);
    expect((await checkpoints.load())?.lastId).toBe('pt-0200');

    const resumed = await new Migrator({ patients, checkpoints, clock }).run({
      batchSize: 100,
      maxBatches: 100,
    });
    expect(resumed.batches[0]!.unchanged).toBeGreaterThan(0);
    expect(patients.writes).toBe(needed);
    expect(await patients.countByVersion()).toEqual({ 4: 1194, 5: 6 });
  });

  it('is a no-op on a second complete run', async () => {
    const { patients, checkpoints } = await seeded();
    const migrator = new Migrator({ patients, checkpoints, clock });
    await migrator.run({ batchSize: 100, maxBatches: 100 });
    const writes = patients.writes;
    const again = await migrator.run({ batchSize: 100, maxBatches: 100, restart: true });
    expect(patients.writes).toBe(writes);
    expect(again.batches.every((b) => b.written === 0)).toBe(true);
  });

  it('picks up a straggler written behind the checkpoint only with restart', async () => {
    const { patients, checkpoints } = await seeded(generatePatients({ count: 20, newer: 0 }));
    const migrator = new Migrator({ patients, checkpoints, clock });
    await migrator.run({ batchSize: 10, maxBatches: 10 });
    await patients.insertMany([
      {
        _id: 'pt-0000',
        _rev: 1,
        name: 'Late',
        species: 'Dog',
        weight: '10 kg',
        ownerName: 'A B',
        ownerPhone: '07700 900001',
        vaccinations: '',
      },
    ]);
    await migrator.run({ batchSize: 10, maxBatches: 10 });
    expect((await patients.get('pt-0000'))?.schemaVersion).toBeUndefined();
    await migrator.run({ batchSize: 10, maxBatches: 10, restart: true });
    expect((await patients.get('pt-0000'))?.schemaVersion).toBe(4);
  });

  it('counts a corrupt document as failed and carries on', async () => {
    const docs = generatePatients({ count: 10, newer: 0 });
    docs[3] = { _id: docs[3]!._id, _rev: 1, schemaVersion: 2, name: 'broken' };
    const { patients, checkpoints } = await seeded(docs);
    const result = await new Migrator({ patients, checkpoints, clock }).run({
      batchSize: 10,
      maxBatches: 1,
    });
    expect(result.batches[0]!.failed).toBe(1);
    expect(result.checkpoint.lastId).toBe(docs[9]!._id);
  });

  it('survives a PATCH landing between its read and its write', async () => {
    const { patients, checkpoints } = await seeded();
    const v1 = (await patients.scanAfter(null, 50)).find((d) => (d.schemaVersion ?? 1) === 1)!;
    let patched = false;
    // eslint-disable-next-line prefer-const
    let app: ReturnType<typeof createApp>;
    const hooks = {
      async beforeWrite(doc: RawPatient) {
        if (doc._id !== v1._id || patched) return;
        patched = true;
        const res = await request(app)
          .patch(`/api/patients/${v1._id}`)
          .set('If-Match', `"${doc._rev}"`)
          .send({ name: 'Edited at the front desk' });
        expect(res.status).toBe(200);
      },
    };
    app = createApp({ repos: { patients, checkpoints }, clock, migratorHooks: hooks });
    const res = await request(app)
      .post('/api/admin/migrations/run')
      .send({ batchSize: 100, maxBatches: 1 });
    expect(res.status).toBe(200);
    expect(res.body.batches[0].conflicts).toBe(1);
    const stored = await patients.get(v1._id);
    expect(stored).toMatchObject({ name: 'Edited at the front desk', schemaVersion: 4, _rev: 2 });
  });

  it('re-reads and re-upcasts when an older app edits the document in between', async () => {
    const { patients, checkpoints } = await seeded();
    const v1 = (await patients.scanAfter(null, 50)).find((d) => (d.schemaVersion ?? 1) === 1)!;
    let edited = false;
    const migrator = new Migrator(
      { patients, checkpoints, clock },
      {
        async beforeWrite(doc) {
          if (doc._id !== v1._id || edited) return;
          edited = true;
          await patients.replaceIf(v1._id, doc._rev, { ...doc, weight: '40 kg' });
        },
      },
    );
    const result = await migrator.run({ batchSize: 100, maxBatches: 1 });
    expect(result.batches[0]!.conflicts).toBe(1);
    const stored = await patients.get(v1._id);
    expect(stored).toMatchObject({ schemaVersion: 4, weightKg: 40, _rev: 3 });
  });

  it('gives up on a document that keeps conflicting and counts it as failed', async () => {
    const { patients, checkpoints } = await seeded(generatePatients({ count: 5, newer: 0 }));
    const target = (await patients.scanAfter(null, 5)).find((d) => (d.schemaVersion ?? 1) < 4)!;
    const migrator = new Migrator(
      { patients, checkpoints, clock },
      {
        async beforeWrite(doc) {
          if (doc._id === target._id) await patients.replaceIf(doc._id, doc._rev, doc);
        },
      },
    );
    const result = await migrator.run({ batchSize: 5, maxBatches: 1 });
    expect(result.batches[0]!.failed).toBe(1);
    expect(result.batches[0]!.conflicts).toBe(5);
  });
});
