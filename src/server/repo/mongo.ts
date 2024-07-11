import type { Collection, Document } from 'mongodb';
import { writePrecondition } from '../../core/guards.js';
import type { RawPatient } from '../../core/schemas/index.js';
import type { Checkpoint, CheckpointRepo, PatientRepo } from './types.js';

type PatientDoc = RawPatient & Document;
type CheckpointDoc = Checkpoint & { _id: string };

export class MongoPatientRepo implements PatientRepo {
  constructor(private readonly collection: Collection<PatientDoc>) {}

  async get(id: string): Promise<RawPatient | null> {
    return (await this.collection.findOne({ _id: id })) as RawPatient | null;
  }

  async insertMany(docs: RawPatient[]): Promise<void> {
    if (docs.length > 0) await this.collection.insertMany(docs as PatientDoc[]);
  }

  async replaceIf(id: string, expectedRev: number, doc: RawPatient): Promise<boolean> {
    const { _id: _ignored, ...rest } = doc;
    const result = await this.collection.replaceOne(writePrecondition(id, expectedRev), {
      ...rest,
      _rev: expectedRev + 1,
    } as Document);
    return result.modifiedCount === 1;
  }

  async scanAfter(id: string | null, limit: number): Promise<RawPatient[]> {
    const filter = id === null ? {} : { _id: { $gt: id } };
    return (await this.collection
      .find(filter)
      .sort({ _id: 1 })
      .limit(limit)
      .toArray()) as RawPatient[];
  }

  async countByVersion(): Promise<Record<number, number>> {
    const rows = await this.collection
      .aggregate<{ _id: number; n: number }>([
        { $group: { _id: { $ifNull: ['$schemaVersion', 1] }, n: { $sum: 1 } } },
      ])
      .toArray();
    return Object.fromEntries(rows.map((r) => [r._id, r.n]));
  }
}

const CHECKPOINT_ID = 'patients';

export class MongoCheckpointRepo implements CheckpointRepo {
  constructor(private readonly collection: Collection<CheckpointDoc>) {}

  async load(): Promise<Checkpoint | null> {
    const doc = await this.collection.findOne({ _id: CHECKPOINT_ID });
    if (!doc) return null;
    const { _id: _ignored, ...checkpoint } = doc;
    return checkpoint;
  }

  async save(checkpoint: Checkpoint): Promise<void> {
    await this.collection.replaceOne({ _id: CHECKPOINT_ID }, { ...checkpoint }, { upsert: true });
  }

  async clear(): Promise<void> {
    await this.collection.deleteOne({ _id: CHECKPOINT_ID });
  }
}
