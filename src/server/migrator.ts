import { FutureSchemaError, InvalidDocumentError, assertSupported } from '../core/guards.js';
import { CURRENT_VERSION, type RawPatient } from '../core/schemas/index.js';
import { upcast } from '../core/upcasters.js';
import { ZodError } from 'zod';
import type { Clock } from './clock.js';
import type { Checkpoint, CheckpointRepo, PatientRepo } from './repo/types.js';

export interface BatchReport {
  /** 1-based batch number across all runs (it survives a restart through the checkpoint). */
  index: number;
  scanned: number;
  written: number;
  /** Documents already at the current version. */
  unchanged: number;
  /** Writes that lost the `_rev` race and were retried after a re-read. */
  conflicts: number;
  skippedNewer: number;
  failed: number;
  lastId: string;
}

export interface RunReport {
  batches: BatchReport[];
  /** True when the scan reached the end of the collection. */
  done: boolean;
  checkpoint: Checkpoint;
}

export interface RunOptions {
  batchSize: number;
  maxBatches: number;
  /** Ignore the saved checkpoint and scan from the first `_id` (picks up stragglers). */
  restart?: boolean;
}

export interface MigratorHooks {
  /** Called right before each conditional write; tests use it to inject a concurrent edit. */
  beforeWrite?(doc: RawPatient): void | Promise<void>;
  /** Called after a batch's writes, before its checkpoint is saved. */
  beforeCheckpoint?(report: BatchReport): void | Promise<void>;
  /** Called after the checkpoint is saved. */
  afterBatch?(report: BatchReport): void | Promise<void>;
}

const MAX_ATTEMPTS = 5;

export const emptyCheckpoint = (clock: Clock): Checkpoint => ({
  lastId: null,
  batches: 0,
  scanned: 0,
  written: 0,
  conflicts: 0,
  skippedNewer: 0,
  failed: 0,
  updatedAt: clock.now().toISOString(),
});

/** Thrown when `run` is called while another run on the same Migrator is still in progress. */
export class MigrationInProgressError extends Error {
  constructor() {
    super('a migration run is already in progress');
    this.name = 'MigrationInProgressError';
  }
}

export class Migrator {
  private running = false;

  constructor(
    private readonly deps: { patients: PatientRepo; checkpoints: CheckpointRepo; clock: Clock },
    private readonly hooks: MigratorHooks = {},
  ) {}

  /**
   * Runs batches until done or `maxBatches`. Only one run may be active per Migrator: two overlapping
   * runs would load the same checkpoint and the slower save would move `lastId` backwards.
   */
  async run(options: RunOptions): Promise<RunReport> {
    if (this.running) throw new MigrationInProgressError();
    this.running = true;
    try {
      return await this.runBatches(options);
    } finally {
      this.running = false;
    }
  }

  private async runBatches(options: RunOptions): Promise<RunReport> {
    const { patients, checkpoints, clock } = this.deps;
    let checkpoint = options.restart ? null : await checkpoints.load();
    checkpoint ??= emptyCheckpoint(clock);
    const batches: BatchReport[] = [];
    let done = false;

    while (batches.length < options.maxBatches) {
      const docs = await patients.scanAfter(checkpoint.lastId, options.batchSize);
      if (docs.length === 0) {
        done = true;
        break;
      }
      const report: BatchReport = {
        index: checkpoint.batches + 1,
        scanned: docs.length,
        written: 0,
        unchanged: 0,
        conflicts: 0,
        skippedNewer: 0,
        failed: 0,
        lastId: docs[docs.length - 1]!._id,
      };
      for (const doc of docs) await this.migrateOne(doc, report);

      await this.hooks.beforeCheckpoint?.(report);
      checkpoint = {
        lastId: report.lastId,
        batches: report.index,
        scanned: checkpoint.scanned + report.scanned,
        written: checkpoint.written + report.written,
        conflicts: checkpoint.conflicts + report.conflicts,
        skippedNewer: checkpoint.skippedNewer + report.skippedNewer,
        failed: checkpoint.failed + report.failed,
        updatedAt: clock.now().toISOString(),
      };
      await checkpoints.save(checkpoint);
      batches.push(report);
      await this.hooks.afterBatch?.(report);
      if (docs.length < options.batchSize) {
        done = true;
        break;
      }
    }
    return { batches, done, checkpoint };
  }

  private async migrateOne(initial: RawPatient, report: BatchReport): Promise<void> {
    const { patients } = this.deps;
    let doc: RawPatient | null = initial;
    for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt += 1) {
      if (doc === null) {
        // Deleted between our read and the retry: nothing is left to migrate, but it was scanned.
        report.unchanged += 1;
        return;
      }
      let version: number;
      try {
        version = assertSupported(doc);
      } catch (err) {
        if (err instanceof FutureSchemaError) report.skippedNewer += 1;
        else if (err instanceof InvalidDocumentError) report.failed += 1;
        else throw err;
        return;
      }
      if (version === CURRENT_VERSION) {
        report.unchanged += 1;
        return;
      }
      let upcasted: RawPatient;
      try {
        upcasted = upcast(doc) as unknown as RawPatient;
      } catch (err) {
        if (err instanceof ZodError || err instanceof InvalidDocumentError) {
          report.failed += 1;
          return;
        }
        throw err;
      }
      await this.hooks.beforeWrite?.(doc);
      if (await patients.replaceIf(doc._id, doc._rev, upcasted)) {
        report.written += 1;
        return;
      }
      report.conflicts += 1;
      doc = await patients.get(doc._id);
    }
    report.failed += 1;
  }
}
