import { afterAll, describe, it } from 'vitest';
import { repoContract } from './repo-contract.js';

const url = process.env.MONGO_URL;

// Opt-in: runs the same contract against a real MongoDB when MONGO_URL is set.
if (url) {
  const { MongoClient } = await import('mongodb');
  const { MongoCheckpointRepo, MongoPatientRepo } = await import('../src/server/repo/mongo.js');
  const client = await new MongoClient(url).connect();
  const dbName = `record_migrator_test_${process.pid}`;
  afterAll(async () => {
    await client.db(dbName).dropDatabase();
    await client.close();
  });
  repoContract('mongo', async () => {
    const db = client.db(dbName);
    await db.dropDatabase();
    return {
      patients: new MongoPatientRepo(db.collection('patients')),
      checkpoints: new MongoCheckpointRepo(db.collection('migration_checkpoints')),
    };
  });
} else {
  describe.skip('repository contract: mongo (set MONGO_URL to run)', () => {
    it('runs against a real MongoDB', () => {});
  });
}
