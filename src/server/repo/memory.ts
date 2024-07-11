import { satisfiesPrecondition } from '../../core/guards.js';
import type { RawPatient } from '../../core/schemas/index.js';
import type { Checkpoint, CheckpointRepo, PatientRepo } from './types.js';

export class MemoryPatientRepo implements PatientRepo {
  private readonly docs = new Map<string, RawPatient>();
  /** Number of successful `replaceIf` calls, for tests and the demo. */
  writes = 0;

  async get(id: string): Promise<RawPatient | null> {
    const doc = this.docs.get(id);
    return doc ? structuredClone(doc) : null;
  }

  async insertMany(docs: RawPatient[]): Promise<void> {
    for (const doc of docs) {
      if (this.docs.has(doc._id)) throw new Error(`duplicate _id ${doc._id}`);
      this.docs.set(doc._id, structuredClone(doc));
    }
  }

  async replaceIf(id: string, expectedRev: number, doc: RawPatient): Promise<boolean> {
    const current = this.docs.get(id);
    if (!current || !satisfiesPrecondition(current, id, expectedRev)) return false;
    this.docs.set(id, { ...structuredClone(doc), _id: id, _rev: expectedRev + 1 });
    this.writes += 1;
    return true;
  }

  async scanAfter(id: string | null, limit: number): Promise<RawPatient[]> {
    const ids = [...this.docs.keys()].filter((k) => id === null || k > id).sort();
    return ids.slice(0, limit).map((k) => structuredClone(this.docs.get(k)!));
  }

  async countByVersion(): Promise<Record<number, number>> {
    const counts: Record<number, number> = {};
    for (const doc of this.docs.values()) {
      const v = doc.schemaVersion ?? 1;
      counts[v] = (counts[v] ?? 0) + 1;
    }
    return counts;
  }
}

export class MemoryCheckpointRepo implements CheckpointRepo {
  private value: Checkpoint | null = null;
  async load(): Promise<Checkpoint | null> {
    return this.value ? { ...this.value } : null;
  }
  async save(checkpoint: Checkpoint): Promise<void> {
    this.value = { ...checkpoint };
  }
  async clear(): Promise<void> {
    this.value = null;
  }
}
