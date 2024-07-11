import { z } from 'zod';
import { MigrationNote, Owner, baseFields } from './common.js';

export const Vaccination = z.object({
  vaccine: z.string().min(1),
  /** ISO calendar date (YYYY-MM-DD), or null when the source text was not an ISO date. */
  date: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/)
    .nullable(),
  /** The original text, kept whenever `date` is null. */
  raw: z.string().optional(),
});
export type Vaccination = z.infer<typeof Vaccination>;

/** Vaccinations become structured objects. */
export const PatientV3 = z.object({
  ...baseFields,
  schemaVersion: z.literal(3),
  species: z.string(),
  weightKg: z.number().nonnegative().nullable(),
  owner: Owner,
  vaccinations: z.array(Vaccination),
  microchip: z.string().nullable(),
  migrationNotes: z.array(MigrationNote),
});
export type PatientV3 = z.infer<typeof PatientV3>;
