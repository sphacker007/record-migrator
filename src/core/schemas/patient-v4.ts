import { z } from 'zod';
import { MigrationNote, Owner, baseFields } from './common.js';
import { Vaccination } from './patient-v3.js';

export const SPECIES = ['canine', 'feline', 'lagomorph', 'avian', 'reptile', 'other'] as const;
export const Species = z.enum(SPECIES);
export type Species = z.infer<typeof Species>;

/** Controlled species vocabulary and a validated 15-digit microchip. */
export const PatientV4 = z.object({
  ...baseFields,
  schemaVersion: z.literal(4),
  species: Species,
  weightKg: z.number().nonnegative().nullable(),
  owner: Owner,
  vaccinations: z.array(Vaccination),
  microchip: z
    .string()
    .regex(/^\d{15}$/)
    .nullable(),
  legacyIdentifiers: z.array(z.string()),
  migrationNotes: z.array(MigrationNote),
});
export type PatientV4 = z.infer<typeof PatientV4>;
