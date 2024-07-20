# record-migrator

[![CI](https://github.com/sphacker007/record-migrator/actions/workflows/ci.yml/badge.svg)](https://github.com/sphacker007/record-migrator/actions/workflows/ci.yml)

![record-migrator](assets/hero.png)

record-migrator is a lazy, resumable schema migration for a MongoDB collection of veterinary patient records that exists in four document shapes. A chain of pure upcasting steps (V1 to V4) converts any document on read, a background migrator rewrites the collection in checkpointed batches, and every write carries a `_rev` precondition so a live edit, or a record already reshaped by a newer app version, is never overwritten. The stack is Express 5, React 19, TypeScript and zod; MongoDB sits behind a repository interface with an in-memory implementation used by the tests and the demo.

## The problem

A practice-management product has stored patient records for five years. Releases left four shapes in one collection: weights as free text in pounds or kilograms (`"26 lb"`, `"12.5kg"`, `"heavy"`), owner fields flat and later embedded, vaccinations as a semicolon string and later objects, and species spelled many ways. A big-bang migration would lock clinics out during opening hours. Version checks are scattered through the code. During a rolling deploy an older app instance can overwrite a record that a newer instance has already reshaped.

record-migrator keeps one version-aware entry point (`upcast`), migrates in the background without downtime, and refuses to write over anything it did not read.

## How it works

```mermaid
flowchart TD
    A[GET request or migrator batch] --> B[Load raw document and _rev]
    B --> C{schemaVersion > 4?}
    C -- yes --> D[FutureSchemaError: 409 or skippedNewer]
    C -- no --> E[Validate against its own version schema]
    E --> F[Upcaster chain v1 to v4<br/>unparseable values become migrationNotes]
    F --> G{Migrator or read-repair?}
    G -- no, plain read --> J[Return V4 document]
    G -- yes --> H[replaceOne with _id, _rev, schemaVersion lte 4]
    H -- conflict --> B
    H -- written --> I[Save checkpoint lastId]
    I --> J
    J --> K[React PatientChart and MigrationConsole]
```

- `src/core/schemas/` holds `PatientV1` to `PatientV4` as zod schemas. A missing `schemaVersion` means 1.
- `src/core/upcasters.ts` has the pure steps `v1to2`, `v2to3`, `v3to4` and `upcast(doc)`, which validates a document against its own version's schema and applies the chain. A step never drops data it cannot parse: it adds an entry to `migrationNotes` (`weight_unparsed`, `vaccination_date_unparsed`, `species_unmapped`, `microchip_invalid`).
- `src/core/guards.ts` defines `FutureSchemaError` and the write precondition `{_id, _rev, schemaVersion <= 4}`.
- `src/server/repo/` defines `PatientRepo` and `CheckpointRepo` with memory and MongoDB implementations. The MongoDB adapter uses `replaceOne` with the precondition and a `$group` aggregation for `countByVersion`.
- `src/server/migrator.ts` scans by `_id` ascending, upcasts, writes with the precondition, re-reads and re-upcasts on conflict, saves the last `_id` after each batch and stops after `maxBatches`.
- `src/server/app.ts` exposes `GET` and `PATCH /api/patients/:id`, `GET /api/admin/schema-stats`, `POST /api/admin/migrations/run` (`batchSize` up to 500 and `maxBatches` up to 100, because a run is one synchronous request; 409 `migration_in_progress` while another run is active) and `GET /api/admin/migrations/status`.
- `src/client/` has `PatientChart` (migrated fields and a migration-notes badge) and `MigrationConsole` (per-version bars, a Run batch button and the checkpoint).

The seeded generator (`src/core/seed.ts`, mulberry32, seed 5) is synthetic: 1,200 fictional patients, 6 of them at version 5 as if written by a newer app, and the rest about 30% v1, 30% v2, 25% v3 and 15% v4, with owner phones in the 07700 900xxx range. About 2% of weights are unparseable (each such document, whatever its version, ends up with a `weight_unparsed` note, so the demo lists about that many), 5% of vaccination dates are not ISO, 3% of microchips have 14 digits, and species come in synonyms (Dog, K9, kitty, Budgie, Ferret and so on).

## Quick start

Requires Node 22.13 or newer (Vitest 5, Vite 8 and ESLint 10 do not support Node 20); CI runs Node 22 and 24.

```bash
npm ci
npm test            # unit, API and component tests (offline)
npm run demo        # migrate 1,200 seeded patients with a simulated crash
npm run build && npm start   # server and UI on http://localhost:3000 (seeded in-memory data)
npm run dev         # Vite dev server; run `npm start` or tsx src/server/index.ts for the API
```

To run against MongoDB set `MONGO_URL` (and optionally `MONGO_DB`) before `npm start`; the server then uses the Mongo repositories and an empty collection. `READ_REPAIR=1` writes upcast documents back on `GET`. The admin endpoints have no authentication and are meant to sit behind your own gateway.

## Example output

Output of `npm run demo`:

```text
seeded 1200 patients (seed 5): v1=381 v2=354 v3=283 v4=176 v5=6
documents below v4: 1018

batch  1  last=pt-0100  scanned=100 written= 89 conflicts=0 skippedNewer=1 failed=0
batch  2  last=pt-0200  scanned=100 written= 85 conflicts=0 skippedNewer=0 failed=0
batch  3  last=pt-0300  scanned=100 written= 86 conflicts=0 skippedNewer=1 failed=0
batch  4  last=pt-0400  scanned=100 written= 85 conflicts=0 skippedNewer=0 failed=0
-- simulated crash after batch 4 --
-- restart: resuming after pt-0400 --
batch  5  last=pt-0500  scanned=100 written= 83 conflicts=0 skippedNewer=1 failed=0
batch  6  last=pt-0600  scanned=100 written= 90 conflicts=0 skippedNewer=0 failed=0
batch  7  last=pt-0700  scanned=100 written= 87 conflicts=0 skippedNewer=1 failed=0
batch  8  last=pt-0800  scanned=100 written= 89 conflicts=0 skippedNewer=0 failed=0
batch  9  last=pt-0900  scanned=100 written= 79 conflicts=0 skippedNewer=1 failed=0
batch 10  last=pt-1000  scanned=100 written= 84 conflicts=0 skippedNewer=0 failed=0
batch 11  last=pt-1100  scanned=100 written= 80 conflicts=0 skippedNewer=1 failed=0
batch 12  last=pt-1200  scanned=100 written= 81 conflicts=0 skippedNewer=0 failed=0

done=true  checkpoint=pt-1200
final counts: v4=1194 v5=6
successful writes: 1018 (documents below v4 at the start: 1018)
skipped newer documents: 6

migration notes by type:
  microchip_invalid (29)  e.g. pt-0057: 98511265133523 | pt-0195: 98511293938256
  species_unmapped (76)  e.g. pt-0047: Ferret | pt-0057: Ferret
  vaccination_date_unparsed (52)  e.g. pt-0024: Rabies 04/07/2024 | pt-0037: Myxomatosis 07/02/2023
  weight_unparsed (23)  e.g. pt-0049: ? | pt-0052: heavy
```

## Design decisions

- **Upcast on read, migrate in the background.** Reads work on any version immediately and the migrator can run at low priority during opening hours. The price is that every code path must go through `upcast`, and the chain has to stay valid forever; the generated-collection checks below exercise it (they compare the chain with itself, so the golden record and an oracle written from the raw v1 fields carry the independent assertions).
- **Optimistic concurrency with `_rev` instead of locks.** A write succeeds only if `_id`, `_rev` and `schemaVersion <= 4` still match, so an edit between the migrator's read and write makes the write fail; the migrator re-reads and re-upcasts. This costs a retry under contention (capped at 5 attempts, then counted as `failed`) but needs no lock collection. The filter uses `$or` with `$exists: false` because `{schemaVersion: {$lte: 4}}` alone does not match a document with no `schemaVersion`, which means version 1.
- **Never drop what cannot be parsed.** A step records `migrationNotes` instead of guessing. `"heavy"` becomes `weightKg: null` plus `weight_unparsed: heavy`; a bad microchip moves to `legacyIdentifiers`. The cost is a larger document and a clinic having to resolve notes by hand.
- **Checkpoint after each batch, not after each document.** A crash between a batch and its checkpoint rescans that batch; documents already at v4 are counted as unchanged, so the number of successful writes still equals the number of documents that needed migrating. The checkpoint is also cheap to write.
- **The migrator skips documents from a newer app.** It counts them (`skippedNewer`) and `GET` answers 409 `schema_from_newer_app` rather than showing a partial view. A rolling deploy therefore cannot downgrade a record.
- **One run at a time per process.** `Migrator.run` refuses an overlapping call (`MigrationInProgressError`, HTTP 409 `migration_in_progress`), because two runs would load the same checkpoint and the slower save would move `lastId` backwards and double-count totals. The guard is in memory, so it covers one server process; running several server instances against the same collection needs a lease or lock outside this project. Document writes stay safe either way because of `_rev`.
- **A scan with a checkpoint misses stragglers.** An older app instance can still insert a v1 document behind the checkpoint; `restart: true` rescans from the beginning (cheap, since v4 documents are skipped), and read-repair or `PATCH` migrate a document the first time it is touched.

## Testing

```bash
npm test
```

The last run reported 84 passed and 1 skipped (the MongoDB contract suite, which runs only when `MONGO_URL` is set; it was also run once against MongoDB 7 and passed 9 of 9). Tests cover:

- weight parsing, each step, and a hand-written golden V1 record pinned to its exact V4 form;
- for all 1,194 non-v5 generated documents: consistency across paths (upcasting from each intermediate form equals upcasting the original; this composes the same step functions, so it checks wiring rather than correctness), idempotence, and validity against `PatientV4`, plus an independent oracle for the v1 documents' weight, owner, microchip and vaccination count;
- the migrator under a crash between batches, a crash before a checkpoint, a `PATCH` landing between read and write, an older app editing in between, and repeated conflicts, and an overlapping run being refused with the checkpoint left monotonic;
- the HTTP API through supertest (409 for v5, 412 on a stale `If-Match`, 428 without one, read-repair, 409 for an overlapping run);
- one repository contract suite run against the memory repositories, and against MongoDB with `MONGO_URL=mongodb://localhost:27017 npm test`;
- `PatientChart` and `MigrationConsole` in jsdom with a mocked `fetch`.

Local checks: `npm run lint`, `npm run format:check`, `npm run typecheck`, `npm test`, `npm run build`.

## Project layout

```text
src/core/              framework-free: schemas/, upcasters.ts, guards.ts, seed.ts
src/server/            app.ts (Express 5), migrator.ts, clock.ts, index.ts, repo/ (types, memory, mongo)
src/client/            React 19: App, PatientChart, MigrationConsole
scripts/demo.ts        seeded migration with a simulated crash
test/                  vitest tests, repository contract suite, golden fixture
```

## License

MIT

## Maintainer

Originally authored by [sphacker007](https://github.com/sphacker007); currently maintained by [Krutik Patel](https://github.com/krutik-hub), Software Engineer.

[LinkedIn](https://www.linkedin.com/in/krutik-d-patel/) · [Email](mailto:pkrutik816@gmail.com)