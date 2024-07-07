import type { MigrationNote, RawPatient } from './schemas/index.js';
import { mapSpecies, parseVaccination, parseWeightKg } from './upcasters.js';

/** mulberry32: a small seeded PRNG returning floats in [0, 1). */
export function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const ANIMAL_NAMES = [
  'Biscuit',
  'Juniper',
  'Mochi',
  'Pepper',
  'Tango',
  'Clover',
  'Waffles',
  'Nimbus',
  'Olive',
  'Bramble',
  'Pixel',
  'Maple',
  'Gizmo',
  'Saffron',
  'Truffle',
  'Comet',
  'Hazel',
  'Ziggy',
];
const OWNER_FIRST = [
  'Alex',
  'Morgan',
  'Jordan',
  'Casey',
  'Riley',
  'Taylor',
  'Jamie',
  'Robin',
  'Sam',
];
const OWNER_LAST = [
  'Ashdown',
  'Brookes',
  'Calloway',
  'Dunmore',
  'Ellery',
  'Fairley',
  'Gresham',
  'Holloway',
];
const SPECIES_RAW = [
  'Dog',
  'Dog',
  'dog',
  'K9',
  'canine',
  'Cat',
  'Cat',
  'kitty',
  'Rabbit',
  'Budgie',
  'Parrot',
  'Bearded dragon',
  'Ferret',
];
const VACCINES = ['Rabies', 'DHPP', 'FVRCP', 'Bordetella', 'Myxomatosis', 'Psittacosis'];

export interface SeedOptions {
  seed?: number;
  count?: number;
  /** Number of documents written by a newer app (schemaVersion 5), spread evenly. */
  newer?: number;
}

export const DEFAULT_SEED: Required<SeedOptions> = { seed: 5, count: 1200, newer: 6 };

interface Truth {
  name: string;
  species: string;
  weightText: string;
  ownerName: string;
  ownerPhone: string;
  vaccinations: { vaccine: string; date: string }[];
  microchip: string | undefined;
}

const pad = (n: number, width: number) => String(n).padStart(width, '0');

/** Deterministic mixed-version patient collection with the defects the migration must handle. */
export function generatePatients(options: SeedOptions = {}): RawPatient[] {
  const { seed, count, newer } = { ...DEFAULT_SEED, ...options };
  const rng = mulberry32(seed);
  const pick = <T>(xs: readonly T[]): T => xs[Math.floor(rng() * xs.length)]!;
  const int = (lo: number, hi: number) => lo + Math.floor(rng() * (hi - lo + 1));
  const newerEvery = newer > 0 ? Math.floor(count / newer) : 0;
  const docs: RawPatient[] = [];
  let newerSoFar = 0;

  for (let i = 1; i <= count; i += 1) {
    const truth = makeTruth(rng, pick, int);
    const id = `pt-${pad(i, 4)}`;
    const isNewer =
      newerEvery > 0 && i % newerEvery === Math.floor(newerEvery / 2) && newerSoFar < newer;
    if (isNewer) newerSoFar += 1;
    const roll = rng();
    const version = isNewer ? 5 : roll < 0.3 ? 1 : roll < 0.6 ? 2 : roll < 0.85 ? 3 : 4;
    docs.push(render(id, version, truth, rng() < 0.5));
  }
  return docs;
}

function makeTruth(
  rng: () => number,
  pick: <T>(xs: readonly T[]) => T,
  int: (a: number, b: number) => number,
): Truth {
  let weightText: string;
  const w = rng();
  if (w < 0.02) weightText = pick(['heavy', '?']);
  else if (w < 0.45) weightText = `${int(4, 110)} ${pick(['lb', 'lbs'])}`;
  else if (w < 0.7) weightText = `${int(2, 45)}.5${pick(['kg', ' kg'])}`;
  else weightText = `${int(1, 50)} kg`;

  const vaccinations = Array.from({ length: int(0, 3) }, () => {
    const date = `${int(2018, 2025)}-${pad(int(1, 12), 2)}-${pad(int(1, 28), 2)}`;
    const dateText =
      rng() < 0.05 ? `${date.slice(8)}/${date.slice(5, 7)}/${date.slice(0, 4)}` : date;
    return { vaccine: pick(VACCINES), date: dateText };
  });

  const chipRoll = rng();
  const digits = (n: number) => Array.from({ length: n }, () => int(0, 9)).join('');
  const microchip =
    chipRoll < 0.1 ? undefined : chipRoll < 0.13 ? `985112${digits(8)}` : `985112${digits(9)}`;

  return {
    name: pick(ANIMAL_NAMES),
    species: pick(SPECIES_RAW),
    weightText,
    ownerName: `${pick(OWNER_FIRST)} ${pick(OWNER_LAST)}`,
    ownerPhone: `07700 900${pad(int(0, 999), 3)}`,
    vaccinations,
    microchip,
  };
}

function render(id: string, version: number, t: Truth, omitVersionOne: boolean): RawPatient {
  const owner = { name: t.ownerName, phone: t.ownerPhone };
  const asText = t.vaccinations.map((v) => `${v.vaccine} ${v.date}`);
  if (version === 1) {
    const doc: RawPatient = {
      _id: id,
      _rev: 1,
      schemaVersion: 1,
      name: t.name,
      species: t.species,
      weight: t.weightText,
      ownerName: t.ownerName,
      ownerPhone: t.ownerPhone,
      vaccinations: asText.join('; '),
    };
    if (t.microchip !== undefined) doc.microchip = t.microchip;
    if (omitVersionOne) delete doc.schemaVersion;
    return doc;
  }
  const weightKg = parseWeightKg(t.weightText);
  // A document already reshaped by v1to2 carries the note for a weight it could not parse.
  const weightNotes: MigrationNote[] =
    weightKg === null ? [{ type: 'weight_unparsed', detail: t.weightText.trim() }] : [];
  const chip = t.microchip ?? null;
  if (version === 2) {
    return {
      _id: id,
      _rev: 1,
      schemaVersion: 2,
      name: t.name,
      species: t.species,
      weightKg,
      owner,
      vaccinations: asText,
      microchip: chip,
      migrationNotes: weightNotes,
    };
  }
  const vaccinations = asText.map((text) => parseVaccination(text).value);
  if (version === 3) {
    return {
      _id: id,
      _rev: 1,
      schemaVersion: 3,
      name: t.name,
      species: t.species,
      weightKg,
      owner,
      vaccinations,
      microchip: chip,
      migrationNotes: weightNotes,
    };
  }
  const valid = chip !== null && /^\d{15}$/.test(chip);
  const base = {
    _id: id,
    _rev: 1,
    name: t.name,
    species: mapSpecies(t.species) ?? 'other',
    weightKg,
    owner,
    vaccinations,
    microchip: valid ? chip : null,
    legacyIdentifiers: chip !== null && !valid ? [chip] : [],
    migrationNotes: weightNotes,
  };
  // Version 5 is a future shape this build does not understand: same data, different layout.
  return version === 4
    ? { ...base, schemaVersion: 4 }
    : { ...base, schemaVersion: 5, weight: { kg: weightKg } };
}
