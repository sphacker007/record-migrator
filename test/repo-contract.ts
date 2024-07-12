import { beforeEach, describe, expect, it } from 'vitest';
import type { RawPatient } from '../src/core/schemas/index.js';
import type { Repos } from '../src/server/repo/types.js';

const doc = (id: string, extra: Record<string, unknown> = {}): RawPatient => ({
  _id: id,
  _rev: 1,
  schemaVersion: 1,
  name: id,
  ...extra,
});

/** A legacy document with no `schemaVersion` key at all (not `undefined`, which Mongo stores as null). */
const unversioned = (id: string): RawPatient => {
  const { schemaVersion: _omit, ...rest } = doc(id);
  return rest as RawPatient;
};

/** Behaviour every PatientRepo / CheckpointRepo pair must share, memory or Mongo. */
export function repoContract(name: string, make: () => Promise<Repos>) {
  describe(`repository contract: ${name}`, () => {
    let repos: Repos;
    beforeEach(async () => {
      repos = await make();
      await repos.patients.insertMany([
        unversioned('a'),
        doc('b'),
        doc('c', { schemaVersion: 2 }),
        doc('d', { schemaVersion: 4 }),
        doc('e', { schemaVersion: 5 }),
      ]);
    });

    it('gets a document by id and returns null for a missing one', async () => {
      expect((await repos.patients.get('b'))?.name).toBe('b');
      expect(await repos.patients.get('zzz')).toBeNull();
    });

    it('scans ascending after a given id', async () => {
      expect((await repos.patients.scanAfter(null, 2)).map((d) => d._id)).toEqual(['a', 'b']);
      expect((await repos.patients.scanAfter('b', 10)).map((d) => d._id)).toEqual(['c', 'd', 'e']);
      expect(await repos.patients.scanAfter('e', 10)).toEqual([]);
    });

    it('counts documents per version, a missing schemaVersion counting as 1', async () => {
      expect(await repos.patients.countByVersion()).toEqual({ 1: 2, 2: 1, 4: 1, 5: 1 });
    });

    it('replaces at the expected revision and bumps _rev', async () => {
      expect(
        await repos.patients.replaceIf('b', 1, doc('b', { schemaVersion: 4, name: 'new' })),
      ).toBe(true);
      const stored = await repos.patients.get('b');
      expect(stored).toMatchObject({ _rev: 2, schemaVersion: 4, name: 'new' });
    });

    it('refuses a stale revision and leaves the document alone', async () => {
      expect(await repos.patients.replaceIf('b', 9, doc('b', { name: 'stale' }))).toBe(false);
      expect((await repos.patients.get('b'))?.name).toBe('b');
    });

    it('refuses to rewrite a document from a newer app', async () => {
      expect(await repos.patients.replaceIf('e', 1, doc('e', { name: 'clobber' }))).toBe(false);
      expect((await repos.patients.get('e'))?.name).toBe('e');
    });

    it('replaces a document that has no schemaVersion', async () => {
      expect(await repos.patients.replaceIf('a', 1, doc('a', { schemaVersion: 4 }))).toBe(true);
    });

    it('returns false when the document does not exist', async () => {
      expect(await repos.patients.replaceIf('nope', 1, doc('nope'))).toBe(false);
    });

    it('stores and clears a checkpoint', async () => {
      expect(await repos.checkpoints.load()).toBeNull();
      const cp = {
        lastId: 'c',
        batches: 1,
        scanned: 3,
        written: 2,
        conflicts: 0,
        skippedNewer: 0,
        failed: 0,
        updatedAt: '2026-01-01T00:00:00.000Z',
      };
      await repos.checkpoints.save(cp);
      expect(await repos.checkpoints.load()).toEqual(cp);
      await repos.checkpoints.save({ ...cp, lastId: 'd' });
      expect((await repos.checkpoints.load())?.lastId).toBe('d');
      await repos.checkpoints.clear();
      expect(await repos.checkpoints.load()).toBeNull();
    });
  });
}
