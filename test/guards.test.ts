import { describe, expect, it } from 'vitest';
import {
  FutureSchemaError,
  assertSupported,
  readVersion,
  satisfiesPrecondition,
  writePrecondition,
} from '../src/core/guards.js';
import { upcast } from '../src/core/upcasters.js';

describe('guards', () => {
  it('reads a missing version as 1', () => {
    expect(readVersion({})).toBe(1);
    expect(readVersion({ schemaVersion: 3 })).toBe(3);
  });

  it('throws FutureSchemaError for versions above 4, in assertSupported and upcast', () => {
    expect(() => assertSupported({ schemaVersion: 5 })).toThrow(FutureSchemaError);
    expect(() => upcast({ _id: 'x', _rev: 1, schemaVersion: 7 })).toThrow(FutureSchemaError);
    expect(assertSupported({ schemaVersion: 4 })).toBe(4);
  });

  it('builds the write precondition with _id, _rev and the version bound', () => {
    const filter = writePrecondition('pt-1', 7);
    expect(filter._id).toBe('pt-1');
    expect(filter._rev).toBe(7);
    expect(JSON.stringify(filter.$or)).toContain('"$lte":4');
  });

  it('evaluates the same precondition in memory', () => {
    const doc = { _id: 'a', _rev: 2, schemaVersion: 3 };
    expect(satisfiesPrecondition(doc, 'a', 2)).toBe(true);
    expect(satisfiesPrecondition(doc, 'a', 1)).toBe(false);
    expect(satisfiesPrecondition({ _id: 'a', _rev: 2 }, 'a', 2)).toBe(true);
    expect(satisfiesPrecondition({ ...doc, schemaVersion: 5 }, 'a', 2)).toBe(false);
  });
});
