import { z } from 'zod';
import { MigrationNote, Owner, baseFields } from './common.js';

/** Numeric weight in kilograms, embedded owner, vaccinations as a list of free-text strings. */
export const PatientV2 = z.object({
  ...baseFields,
  schemaVersion: z.literal(2),
  species: z.string(),
  weightKg: z.number().nonnegative().nullable(),
  owner: Owner,
  vaccinations: z.array(z.string()),
  microchip: z.string().nullable(),
  migrationNotes: z.array(MigrationNote),
});
export type PatientV2 = z.infer<typeof PatientV2>;
