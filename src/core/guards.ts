import { CURRENT_VERSION } from './schemas/index.js';

/** Thrown for a document written by a newer app version than this one. */
export class FutureSchemaError extends Error {
  readonly schemaVersion: number;
  constructor(schemaVersion: number) {
    super(`document has schemaVersion ${schemaVersion}, newer than supported ${CURRENT_VERSION}`);
    this.name = 'FutureSchemaError';
    this.schemaVersion = schemaVersion;
  }
}

/** Thrown when `schemaVersion` is present but not a positive integer. */
export class InvalidDocumentError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'InvalidDocumentError';
  }
}

/** The version of a stored document. A missing `schemaVersion` means 1. */
export function readVersion(doc: { schemaVersion?: unknown }): number {
  const v = doc.schemaVersion;
  if (v === undefined) return 1;
  if (typeof v !== 'number' || !Number.isInteger(v) || v < 1) {
    throw new InvalidDocumentError(`invalid schemaVersion: ${String(v)}`);
  }
  return v;
}

/** Throws FutureSchemaError for a document this build must not touch. */
export function assertSupported(doc: { schemaVersion?: unknown }): number {
  const version = readVersion(doc);
  if (version > CURRENT_VERSION) throw new FutureSchemaError(version);
  return version;
}

/**
 * Filter every write carries: the document must still be at the revision that was read and must
 * not have been reshaped by a newer app. A missing `schemaVersion` counts as version 1, which
 * `{$lte: 4}` alone would not match in MongoDB.
 */
export function writePrecondition(id: string, expectedRev: number) {
  return {
    _id: id,
    _rev: expectedRev,
    $or: [{ schemaVersion: { $lte: CURRENT_VERSION } }, { schemaVersion: { $exists: false } }],
  };
}

/** The same precondition evaluated in memory, for the in-memory repository. */
export function satisfiesPrecondition(
  doc: { _id: string; _rev: number; schemaVersion?: unknown },
  id: string,
  expectedRev: number,
): boolean {
  if (doc._id !== id || doc._rev !== expectedRev) return false;
  return (
    doc.schemaVersion === undefined ||
    (typeof doc.schemaVersion === 'number' && doc.schemaVersion <= CURRENT_VERSION)
  );
}
