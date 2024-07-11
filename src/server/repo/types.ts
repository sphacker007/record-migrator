import type { RawPatient } from '../../core/schemas/index.js';

export interface Checkpoint {
  /** Last `_id` fully processed; null before the first batch. */
  lastId: string | null;
  batches: number;
  scanned: number;
  written: number;
  conflicts: number;
  skippedNewer: number;
  failed: number;
  updatedAt: string;
}

export interface PatientRepo {
  get(id: string): Promise<RawPatient | null>;
  /** Insert documents (used for seeding). */
  insertMany(docs: RawPatient[]): Promise<void>;
  /**
   * Replace the document only if it is still at `expectedRev` and not newer than this app's
   * schema. The stored `_rev` becomes `expectedRev + 1`. Returns false when the precondition fails.
   */
  replaceIf(id: string, expectedRev: number, doc: RawPatient): Promise<boolean>;
  /** Up to `limit` documents with `_id` greater than `id` (all when null), ascending by `_id`. */
  scanAfter(id: string | null, limit: number): Promise<RawPatient[]>;
  /** Document count per schema version; a missing `schemaVersion` counts as 1. */
  countByVersion(): Promise<Record<number, number>>;
}

export interface CheckpointRepo {
  load(): Promise<Checkpoint | null>;
  save(checkpoint: Checkpoint): Promise<void>;
  clear(): Promise<void>;
}

export interface Repos {
  patients: PatientRepo;
  checkpoints: CheckpointRepo;
}
