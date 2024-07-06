import { generatePatients } from '../src/core/seed.js';
import { fixedClock } from '../src/server/clock.js';
import { Migrator, type BatchReport } from '../src/server/migrator.js';
import { MemoryCheckpointRepo, MemoryPatientRepo } from '../src/server/repo/memory.js';

const BATCH_SIZE = 100;
const CRASH_AFTER = 4;

class SimulatedCrash extends Error {}

const clock = fixedClock('2026-01-15T09:00:00.000Z');
const patients = new MemoryPatientRepo();
const checkpoints = new MemoryCheckpointRepo();
await patients.insertMany(generatePatients());

const fmt = (counts: Record<number, number>) =>
  Object.keys(counts)
    .map(Number)
    .sort((a, b) => a - b)
    .map((v) => `v${v}=${counts[v]}`)
    .join(' ');

const before = await patients.countByVersion();
const needMigrating = Object.entries(before)
  .filter(([v]) => Number(v) < 4)
  .reduce((sum, [, n]) => sum + n, 0);
console.log(`seeded 1200 patients (seed 5): ${fmt(before)}`);
console.log(`documents below v4: ${needMigrating}`);
console.log('');

const line = (r: BatchReport) =>
  `batch ${String(r.index).padStart(2)}  last=${r.lastId}  scanned=${String(r.scanned).padStart(3)} ` +
  `written=${String(r.written).padStart(3)} conflicts=${r.conflicts} skippedNewer=${r.skippedNewer} failed=${r.failed}`;

const first = new Migrator(
  { patients, checkpoints, clock },
  {
    afterBatch(report) {
      console.log(line(report));
      if (report.index === CRASH_AFTER) throw new SimulatedCrash('process killed');
    },
  },
);
try {
  await first.run({ batchSize: BATCH_SIZE, maxBatches: Infinity });
} catch (err) {
  if (!(err instanceof SimulatedCrash)) throw err;
  console.log(`-- simulated crash after batch ${CRASH_AFTER} --`);
}

const saved = await checkpoints.load();
console.log(`-- restart: resuming after ${saved?.lastId} --`);
const second = new Migrator(
  { patients, checkpoints, clock },
  { afterBatch: (r) => console.log(line(r)) },
);
const result = await second.run({ batchSize: BATCH_SIZE, maxBatches: Infinity });

console.log('');
console.log(`done=${result.done}  checkpoint=${result.checkpoint.lastId}`);
console.log(`final counts: ${fmt(await patients.countByVersion())}`);
console.log(
  `successful writes: ${patients.writes} (documents below v4 at the start: ${needMigrating})`,
);
console.log(`skipped newer documents: ${result.checkpoint.skippedNewer}`);

const byType = new Map<string, string[]>();
for (let cursor: string | null = null; ;) {
  const page = await patients.scanAfter(cursor, 200);
  if (page.length === 0) break;
  for (const doc of page) {
    const notes = (doc.migrationNotes ?? []) as { type: string; detail: string }[];
    for (const n of notes)
      byType.set(n.type, [...(byType.get(n.type) ?? []), `${doc._id}: ${n.detail}`]);
  }
  cursor = page[page.length - 1]!._id;
}
console.log('');
console.log('migration notes by type:');
for (const type of [...byType.keys()].sort()) {
  const items = byType.get(type)!;
  console.log(`  ${type} (${items.length})  e.g. ${items.slice(0, 2).join(' | ')}`);
}
