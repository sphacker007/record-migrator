import path from 'node:path';
import { existsSync } from 'node:fs';
import express from 'express';
import { MongoClient } from 'mongodb';
import { generatePatients } from '../core/seed.js';
import { createApp } from './app.js';
import { systemClock } from './clock.js';
import { MemoryCheckpointRepo, MemoryPatientRepo } from './repo/memory.js';
import { MongoCheckpointRepo, MongoPatientRepo } from './repo/mongo.js';
import type { Repos } from './repo/types.js';

async function buildRepos(): Promise<Repos> {
  const url = process.env.MONGO_URL;
  if (url) {
    const db = (await new MongoClient(url).connect()).db(process.env.MONGO_DB ?? 'record_migrator');
    return {
      patients: new MongoPatientRepo(db.collection('patients')),
      checkpoints: new MongoCheckpointRepo(db.collection('migration_checkpoints')),
    };
  }
  const patients = new MemoryPatientRepo();
  await patients.insertMany(generatePatients());
  return { patients, checkpoints: new MemoryCheckpointRepo() };
}

const repos = await buildRepos();
const api = createApp({ repos, clock: systemClock, readRepair: process.env.READ_REPAIR === '1' });

const clientDir = path.resolve(import.meta.dirname, '../../client');
if (existsSync(clientDir)) api.use(express.static(clientDir));

const port = Number(process.env.PORT ?? 3000);
const server = api.listen(port, () => {
  const address = server.address();
  const actual = typeof address === 'object' && address ? address.port : port;
  console.log(`record-migrator listening on http://localhost:${actual}`);
});
