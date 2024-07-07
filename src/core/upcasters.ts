import { assertSupported } from './guards.js';
import {
  CURRENT_VERSION,
  SCHEMAS,
  type MigrationNote,
  type Patient,
  type PatientV1,
  type PatientV2,
  type PatientV3,
  type PatientV4,
  type Species,
  type Vaccination,
} from './schemas/index.js';

export const KG_PER_LB = 0.45359237;

const round2 = (n: number) => Math.round((n + Number.EPSILON) * 100) / 100;

/** Parse free-text weights such as "26 lb", "8 lbs", "12.5kg". Returns null when unparseable. */
export function parseWeightKg(text: string): number | null {
  const m = /^\s*(\d+(?:\.\d+)?)\s*(lbs?|kgs?)\s*$/i.exec(text);
  if (!m) return null;
  const value = Number(m[1]);
  return round2(m[2]!.toLowerCase().startsWith('lb') ? value * KG_PER_LB : value);
}

/** V1 -> V2: numeric weight, embedded owner, vaccination string split on ";". */
export function v1to2(doc: PatientV1): PatientV2 {
  const notes: MigrationNote[] = [];
  const weightKg = parseWeightKg(doc.weight);
  if (weightKg === null && doc.weight.trim() !== '') {
    notes.push({ type: 'weight_unparsed', detail: doc.weight.trim() });
  }
  return {
    _id: doc._id,
    _rev: doc._rev,
    schemaVersion: 2,
    name: doc.name,
    species: doc.species,
    weightKg,
    owner: { name: doc.ownerName, phone: doc.ownerPhone },
    vaccinations: doc.vaccinations
      .split(';')
      .map((s) => s.trim())
      .filter((s) => s !== ''),
    microchip: doc.microchip ?? null,
    migrationNotes: notes,
  };
}

function isIsoDate(text: string): boolean {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(text);
  if (!m) return false;
  const [y, mo, d] = [Number(m[1]), Number(m[2]), Number(m[3])];
  const date = new Date(Date.UTC(y, mo - 1, d));
  return date.getUTCFullYear() === y && date.getUTCMonth() === mo - 1 && date.getUTCDate() === d;
}

/** Parse "Rabies 2021-03-01" into a structured vaccination; anything else keeps its raw text. */
export function parseVaccination(text: string): { value: Vaccination; parsed: boolean } {
  const trimmed = text.trim();
  const m = /^(.*?)\s*(\d{4}-\d{2}-\d{2})$/.exec(trimmed);
  if (m && isIsoDate(m[2]!)) {
    return {
      value: { vaccine: m[1]!.trim().toLowerCase() || 'unknown', date: m[2]! },
      parsed: true,
    };
  }
  const vaccine =
    trimmed
      .replace(/\s*[\d/.-]+$/, '')
      .trim()
      .toLowerCase() || 'unknown';
  return { value: { vaccine, date: null, raw: trimmed }, parsed: false };
}

/** V2 -> V3: vaccination strings become `{vaccine, date, raw?}` (ISO dates only). */
export function v2to3(doc: PatientV2): PatientV3 {
  const notes = [...doc.migrationNotes];
  const vaccinations = doc.vaccinations.map((text) => {
    const { value, parsed } = parseVaccination(text);
    if (!parsed) notes.push({ type: 'vaccination_date_unparsed', detail: value.raw ?? text });
    return value;
  });
  return { ...doc, schemaVersion: 3, vaccinations, migrationNotes: notes };
}

const SPECIES_SYNONYMS: Record<string, Species> = {
  dog: 'canine',
  k9: 'canine',
  canine: 'canine',
  puppy: 'canine',
  cat: 'feline',
  kitty: 'feline',
  kitten: 'feline',
  feline: 'feline',
  rabbit: 'lagomorph',
  bunny: 'lagomorph',
  lagomorph: 'lagomorph',
  budgie: 'avian',
  parrot: 'avian',
  bird: 'avian',
  cockatiel: 'avian',
  avian: 'avian',
  'bearded dragon': 'reptile',
  lizard: 'reptile',
  gecko: 'reptile',
  snake: 'reptile',
  tortoise: 'reptile',
  reptile: 'reptile',
};

/** Map a free-text species to the controlled vocabulary; null when there is no synonym. */
export function mapSpecies(text: string): Species | null {
  const key = text.trim().toLowerCase().replace(/\s+/g, ' ');
  return SPECIES_SYNONYMS[key] ?? null;
}

/** V3 -> V4: controlled species, validated microchip, invalid identifiers kept aside. */
export function v3to4(doc: PatientV3): PatientV4 {
  const notes = [...doc.migrationNotes];
  const mapped = mapSpecies(doc.species);
  const species: Species = mapped ?? 'other';
  if (mapped === null && doc.species.trim().toLowerCase() !== 'other') {
    notes.push({ type: 'species_unmapped', detail: doc.species.trim() });
  }
  let microchip: string | null = null;
  const legacyIdentifiers: string[] = [];
  if (doc.microchip !== null && doc.microchip.trim() !== '') {
    const chip = doc.microchip.trim();
    if (/^\d{15}$/.test(chip)) {
      microchip = chip;
    } else {
      legacyIdentifiers.push(chip);
      notes.push({ type: 'microchip_invalid', detail: chip });
    }
  }
  return {
    _id: doc._id,
    _rev: doc._rev,
    schemaVersion: 4,
    name: doc.name,
    species,
    weightKg: doc.weightKg,
    owner: doc.owner,
    vaccinations: doc.vaccinations,
    microchip,
    legacyIdentifiers,
    migrationNotes: notes,
  };
}

type Step = (doc: never) => unknown;
const STEPS: Record<number, Step> = { 1: v1to2, 2: v2to3, 3: v3to4 };

/**
 * Validate a stored document against its own version's schema, then apply the chain up to V4.
 * Throws FutureSchemaError for newer documents and ZodError / InvalidDocumentError for corrupt ones.
 */
export function upcast(doc: unknown): Patient {
  let version = assertSupported(doc as { schemaVersion?: unknown });
  let current: unknown = SCHEMAS[version]!.parse(doc);
  while (version < CURRENT_VERSION) {
    current = STEPS[version]!(current as never);
    version += 1;
    current = SCHEMAS[version]!.parse(current);
  }
  return current as Patient;
}
