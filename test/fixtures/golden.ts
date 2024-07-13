import type { Patient, PatientV1 } from '../../src/core/schemas/index.js';

/** A hand-written V1 record exercising every conversion in the chain. */
export const goldenV1: PatientV1 = {
  _id: 'pt-golden',
  _rev: 3,
  name: 'Rex',
  species: 'K9',
  weight: '26 lb',
  ownerName: 'Alex Ashdown',
  ownerPhone: '07700 900123',
  vaccinations: 'Rabies 2021-03-01; DHPP 01/03/2021',
  microchip: '98511200345678',
};

/** Its exact V4 form, written out by hand. */
export const goldenV4: Patient = {
  _id: 'pt-golden',
  _rev: 3,
  schemaVersion: 4,
  name: 'Rex',
  species: 'canine',
  weightKg: 11.79,
  owner: { name: 'Alex Ashdown', phone: '07700 900123' },
  vaccinations: [
    { vaccine: 'rabies', date: '2021-03-01' },
    { vaccine: 'dhpp', date: null, raw: 'DHPP 01/03/2021' },
  ],
  microchip: null,
  legacyIdentifiers: ['98511200345678'],
  migrationNotes: [
    { type: 'vaccination_date_unparsed', detail: 'DHPP 01/03/2021' },
    { type: 'microchip_invalid', detail: '98511200345678' },
  ],
};
