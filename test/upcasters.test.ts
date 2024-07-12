import { describe, expect, it } from 'vitest';
import { InvalidDocumentError } from '../src/core/guards.js';
import { PatientV1, PatientV2, PatientV3, PatientV4 } from '../src/core/schemas/index.js';
import { generatePatients } from '../src/core/seed.js';
import {
  mapSpecies,
  parseVaccination,
  parseWeightKg,
  upcast,
  v1to2,
  v2to3,
  v3to4,
} from '../src/core/upcasters.js';
import { goldenV1, goldenV4 } from './fixtures/golden.js';

describe('weight parsing', () => {
  it.each([
    ['26 lb', 11.79],
    ['8 lbs', 3.63],
    ['12.5kg', 12.5],
    ['12 kg', 12],
  ])('%s -> %s kg', (text, kg) => {
    expect(parseWeightKg(text)).toBe(kg);
  });

  it('records an unparseable weight as a note instead of dropping it', () => {
    const v2 = v1to2({ ...goldenV1, weight: 'heavy' });
    expect(v2.weightKg).toBeNull();
    expect(v2.migrationNotes).toContainEqual({ type: 'weight_unparsed', detail: 'heavy' });
  });

  it('rejects a bare number with no unit', () => {
    expect(parseWeightKg('12')).toBeNull();
  });
});

describe('v1to2', () => {
  it('embeds the owner and splits vaccinations on semicolons, skipping blanks', () => {
    const v2 = v1to2({ ...goldenV1, vaccinations: ' Rabies 2021-03-01 ;; DHPP 2022-01-02; ' });
    expect(v2.owner).toEqual({ name: 'Alex Ashdown', phone: '07700 900123' });
    expect(v2.vaccinations).toEqual(['Rabies 2021-03-01', 'DHPP 2022-01-02']);
    expect(v2.schemaVersion).toBe(2);
  });

  it('treats a missing microchip as null', () => {
    const { microchip: _chip, ...noChip } = goldenV1;
    expect(v1to2(noChip).microchip).toBeNull();
  });
});

describe('v2to3 and vaccination parsing', () => {
  it('keeps ISO dates and lowercases the vaccine name', () => {
    expect(parseVaccination('Rabies 2021-03-01')).toEqual({
      value: { vaccine: 'rabies', date: '2021-03-01' },
      parsed: true,
    });
  });

  it('keeps the raw text when the date is not ISO', () => {
    expect(parseVaccination('DHPP 01/03/2021').value).toEqual({
      vaccine: 'dhpp',
      date: null,
      raw: 'DHPP 01/03/2021',
    });
  });

  it('does not accept an impossible ISO date', () => {
    expect(parseVaccination('Rabies 2021-02-30').parsed).toBe(false);
  });

  it('records a note for a vaccination with no date at all', () => {
    const v3 = v2to3(v1to2({ ...goldenV1, vaccinations: 'Rabies' }));
    expect(v3.vaccinations).toEqual([{ vaccine: 'rabies', date: null, raw: 'Rabies' }]);
    expect(v3.migrationNotes).toContainEqual({
      type: 'vaccination_date_unparsed',
      detail: 'Rabies',
    });
  });
});

describe('v3to4', () => {
  it.each([
    ['Dog', 'canine'],
    ['K9', 'canine'],
    ['kitty', 'feline'],
    ['  Rabbit ', 'lagomorph'],
    ['Budgie', 'avian'],
    ['Bearded dragon', 'reptile'],
  ])('maps %s to %s', (raw, species) => {
    expect(mapSpecies(raw)).toBe(species);
  });

  it('maps an unknown species to other and notes the original', () => {
    const v4 = v3to4(v2to3(v1to2({ ...goldenV1, species: 'Ferret' })));
    expect(v4.species).toBe('other');
    expect(v4.migrationNotes).toContainEqual({ type: 'species_unmapped', detail: 'Ferret' });
  });

  it('keeps a valid 15-digit microchip and moves an invalid one aside', () => {
    const valid = upcast({ ...goldenV1, microchip: '985112003456789' });
    expect(valid.microchip).toBe('985112003456789');
    expect(valid.legacyIdentifiers).toEqual([]);
    const invalid = upcast(goldenV1);
    expect(invalid.microchip).toBeNull();
    expect(invalid.legacyIdentifiers).toEqual(['98511200345678']);
  });
});

describe('upcast', () => {
  it('turns the golden V1 record into exactly the golden V4 document', () => {
    expect(upcast(goldenV1)).toEqual(goldenV4);
  });

  it('has exactly two notes for the golden record', () => {
    expect(upcast(goldenV1).migrationNotes.map((n) => n.type)).toEqual([
      'vaccination_date_unparsed',
      'microchip_invalid',
    ]);
  });

  it('treats a missing schemaVersion as 1 and an explicit 1 the same', () => {
    expect(upcast({ ...goldenV1, schemaVersion: 1 })).toEqual(goldenV4);
  });

  it('validates a document against its own version before upcasting', () => {
    expect(() => upcast({ ...goldenV1, weight: 12 })).toThrow();
  });

  it('rejects a nonsense schemaVersion', () => {
    expect(() => upcast({ ...goldenV1, schemaVersion: 'two' })).toThrow(InvalidDocumentError);
    expect(() => upcast({ ...goldenV1, schemaVersion: 0 })).toThrow(InvalidDocumentError);
  });
});

describe('chain properties over the generated collection', () => {
  const docs = generatePatients().filter((d) => d.schemaVersion !== 5);

  it('covers 1,194 documents of every version', () => {
    expect(docs).toHaveLength(1194);
    const versions = new Set(docs.map((d) => d.schemaVersion ?? 1));
    expect([...versions].sort()).toEqual([1, 2, 3, 4]);
  });

  it('is consistent across paths: upcasting from any intermediate form gives the same V4 (composition check, not an oracle)', () => {
    for (const d of docs) {
      const expected = upcast(d);
      const version = d.schemaVersion ?? 1;
      if (version === 1) {
        const a = v1to2(PatientV1.parse(d));
        const b = v2to3(a);
        expect(upcast(a)).toEqual(expected);
        expect(upcast(b)).toEqual(expected);
        expect(v3to4(b)).toEqual(expected);
      } else if (version === 2) {
        const b = v2to3(PatientV2.parse(d));
        expect(upcast(b)).toEqual(expected);
        expect(v3to4(b)).toEqual(expected);
      } else if (version === 3) {
        expect(v3to4(PatientV3.parse(d))).toEqual(expected);
      }
    }
  });

  it('matches an independent oracle written from the raw v1 fields', () => {
    const v1 = docs.filter((d) => (d.schemaVersion ?? 1) === 1);
    expect(v1.length).toBeGreaterThan(300);
    for (const d of v1) {
      const out = upcast(d);
      const m = /^(\d+(?:\.\d+)?)\s*(lbs?|kg)$/.exec(String(d.weight));
      const kg = m ? Math.round(Number(m[1]) * (m[2] === 'kg' ? 1 : 0.45359237) * 100) / 100 : null;
      expect(out.weightKg).toBeCloseTo(kg ?? 0, 2);
      expect(out.weightKg === null).toBe(kg === null);
      expect(out.owner).toEqual({ name: d.ownerName, phone: d.ownerPhone });
      const chip = d.microchip as string | undefined;
      expect(out.microchip).toBe(chip && /^\d{15}$/.test(chip) ? chip : null);
      expect(out.legacyIdentifiers).toEqual(chip && !/^\d{15}$/.test(chip) ? [chip] : []);
      expect(out.vaccinations).toHaveLength(
        String(d.vaccinations)
          .split(';')
          .filter((x) => x.trim()).length,
      );
    }
  });

  it('is idempotent', () => {
    for (const d of docs) {
      const once = upcast(d);
      expect(upcast(once)).toEqual(once);
    }
  });

  it('always yields a valid V4 document', () => {
    for (const d of docs) {
      expect(PatientV4.safeParse(upcast(d)).success).toBe(true);
    }
  });

  it('never loses a value it could not parse', () => {
    for (const d of docs) {
      const v4 = upcast(d);
      if (typeof d.weight === 'string' && parseWeightKg(d.weight) === null) {
        expect(v4.migrationNotes).toContainEqual({ type: 'weight_unparsed', detail: d.weight });
      }
    }
  });
});
