import { z } from 'zod';
import { baseFields } from './common.js';

/** Shape of the first releases: free-text weight, flat owner fields, semicolon vaccination string. */
export const PatientV1 = z.object({
  ...baseFields,
  schemaVersion: z.literal(1).optional(),
  species: z.string(),
  weight: z.string(),
  ownerName: z.string(),
  ownerPhone: z.string(),
  vaccinations: z.string(),
  microchip: z.string().optional(),
});
export type PatientV1 = z.infer<typeof PatientV1>;
