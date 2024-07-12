import { MemoryCheckpointRepo, MemoryPatientRepo } from '../src/server/repo/memory.js';
import { repoContract } from './repo-contract.js';

repoContract('memory', async () => ({
  patients: new MemoryPatientRepo(),
  checkpoints: new MemoryCheckpointRepo(),
}));
