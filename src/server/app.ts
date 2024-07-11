import express, { type Express, type NextFunction, type Request, type Response } from 'express';
import { z } from 'zod';
import { FutureSchemaError, InvalidDocumentError } from '../core/guards.js';
import { Owner, type Patient, type RawPatient } from '../core/schemas/index.js';
import { upcast } from '../core/upcasters.js';
import type { Clock } from './clock.js';
import { MigrationInProgressError, Migrator, type MigratorHooks } from './migrator.js';
import type { Repos } from './repo/types.js';

export interface AppOptions {
  repos: Repos;
  clock: Clock;
  /** Write the upcast document back after a GET (best effort, same `_rev` precondition). */
  readRepair?: boolean;
  migratorHooks?: MigratorHooks;
}

const PatchBody = z
  .object({
    name: z.string().min(1).optional(),
    weightKg: z.number().nonnegative().nullable().optional(),
    owner: Owner.partial().optional(),
  })
  .strict();

/** A run is one synchronous HTTP request, so the caps bound it to at most 50,000 documents. */
const RunBody = z.object({
  batchSize: z.number().int().min(1).max(500),
  maxBatches: z.number().int().min(1).max(100),
  restart: z.boolean().optional(),
});

const NEWER = { error: 'schema_from_newer_app' } as const;

function parseIfMatch(header: string | undefined): number | null {
  if (!header) return null;
  const m = /^(?:W\/)?"?(\d+)"?$/.exec(header.trim());
  return m ? Number(m[1]) : null;
}

export function createApp({
  repos,
  clock,
  readRepair = false,
  migratorHooks,
}: AppOptions): Express {
  const app = express();
  app.use(express.json());
  const migrator = new Migrator({ ...repos, clock }, migratorHooks);

  async function counts() {
    const byVersion = await repos.patients.countByVersion();
    const total = Object.values(byVersion).reduce((a, b) => a + b, 0);
    return { counts: byVersion, total };
  }

  app.get('/api/patients/:id', async (req, res) => {
    const raw = await repos.patients.get(req.params.id);
    if (!raw) return void res.status(404).json({ error: 'not_found' });
    let patient: Patient;
    try {
      patient = upcast(raw);
    } catch (err) {
      if (err instanceof FutureSchemaError) {
        return void res.status(409).json({ ...NEWER, schemaVersion: err.schemaVersion });
      }
      if (err instanceof z.ZodError || err instanceof InvalidDocumentError) {
        return void res.status(422).json({ error: 'invalid_document' });
      }
      throw err;
    }
    let rev = raw._rev;
    if (readRepair && raw.schemaVersion !== 4) {
      // A lost race (someone wrote first) is not reported: the response is the upcast of what was
      // read, with that read's ETag, so a PATCH using it gets 412 instead of overwriting the newer write.
      if (await repos.patients.replaceIf(raw._id, raw._rev, patient as unknown as RawPatient)) {
        rev += 1;
      }
    }
    res.set('ETag', `"${rev}"`).json({ ...patient, _rev: rev });
  });

  app.patch('/api/patients/:id', async (req, res) => {
    const expected = parseIfMatch(req.header('If-Match'));
    if (expected === null) {
      return void res.status(428).json({ error: 'if_match_required' });
    }
    const body = PatchBody.safeParse(req.body);
    if (!body.success) {
      return void res.status(400).json({ error: 'invalid_body', issues: body.error.issues });
    }
    const raw = await repos.patients.get(req.params.id);
    if (!raw) return void res.status(404).json({ error: 'not_found' });
    let current: Patient;
    try {
      current = upcast(raw);
    } catch (err) {
      if (err instanceof FutureSchemaError) {
        return void res.status(409).json({ ...NEWER, schemaVersion: err.schemaVersion });
      }
      throw err;
    }
    if (raw._rev !== expected) {
      return void res.status(412).json({ error: 'precondition_failed', currentRev: raw._rev });
    }
    const { name, weightKg, owner } = body.data;
    const next: Patient = {
      ...current,
      ...(name !== undefined && { name }),
      ...(weightKg !== undefined && { weightKg }),
      ...(owner !== undefined && { owner: { ...current.owner, ...owner } }),
    };
    if (!(await repos.patients.replaceIf(raw._id, expected, next as unknown as RawPatient))) {
      return void res.status(412).json({ error: 'precondition_failed' });
    }
    const rev = expected + 1;
    res.set('ETag', `"${rev}"`).json({ ...next, _rev: rev });
  });

  app.get('/api/admin/schema-stats', async (_req, res) => {
    res.json(await counts());
  });

  app.get('/api/admin/migrations/status', async (_req, res) => {
    const checkpoint = await repos.checkpoints.load();
    res.json({ checkpoint, ...(await counts()) });
  });

  app.post('/api/admin/migrations/run', async (req, res) => {
    const body = RunBody.safeParse(req.body);
    if (!body.success) {
      return void res.status(400).json({ error: 'invalid_body', issues: body.error.issues });
    }
    let report;
    try {
      report = await migrator.run(body.data);
    } catch (err) {
      if (err instanceof MigrationInProgressError) {
        return void res.status(409).json({ error: 'migration_in_progress' });
      }
      throw err;
    }
    res.json({ ...report, ...(await counts()) });
  });

  app.use((err: unknown, _req: Request, res: Response, _next: NextFunction) => {
    const status = (err as { status?: number }).status;
    if (status === 400) return void res.status(400).json({ error: 'invalid_json' });
    res.status(500).json({ error: 'internal_error' });
  });

  return app;
}
