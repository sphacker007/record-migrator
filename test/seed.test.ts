import { describe, expect, it } from 'vitest';
import { generatePatients, mulberry32 } from '../src/core/seed.js';

describe('seeded generator', () => {
  const docs = generatePatients();

  it('is deterministic', () => {
    expect(generatePatients()).toEqual(docs);
    expect(generatePatients({ seed: 6 })).not.toEqual(docs);
    expect(mulberry32(5)()).toBe(mulberry32(5)());
  });

  it('produces 1,200 unique ids, exactly 6 of them written by a newer app', () => {
    expect(docs).toHaveLength(1200);
    expect(new Set(docs.map((d) => d._id)).size).toBe(1200);
    expect(docs.filter((d) => d.schemaVersion === 5)).toHaveLength(6);
  });

  it('spreads versions roughly 30/30/25/15 among the rest', () => {
    const rest = docs.filter((d) => d.schemaVersion !== 5);
    const share = (v: number) =>
      rest.filter((d) => (d.schemaVersion ?? 1) === v).length / rest.length;
    expect(share(1)).toBeGreaterThan(0.26);
    expect(share(1)).toBeLessThan(0.36);
    expect(share(4)).toBeGreaterThan(0.1);
    expect(share(4)).toBeLessThan(0.2);
  });

  it('leaves schemaVersion off some v1 documents', () => {
    expect(docs.some((d) => d.schemaVersion === undefined && 'weight' in d)).toBe(true);
  });

  it('keeps phone numbers in the reserved drama range', () => {
    for (const d of docs.filter((x) => typeof x.ownerPhone === 'string')) {
      expect(d.ownerPhone).toMatch(/^07700 900\d{3}$/);
    }
  });

  it('records a weight_unparsed note on every reshaped document whose weight is null', () => {
    const reshaped = docs.filter((d) => (d.schemaVersion ?? 1) >= 2 && d.schemaVersion !== 5);
    const nullWeight = reshaped.filter((d) => d.weightKg === null);
    expect(nullWeight.length).toBeGreaterThan(0);
    for (const d of nullWeight) {
      expect(d.migrationNotes).toEqual([
        { type: 'weight_unparsed', detail: expect.stringMatching(/^(heavy|\?)$/) },
      ]);
    }
  });
});
