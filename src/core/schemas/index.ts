import type { z } from 'zod';
import { PatientV1 } from './patient-v1.js';
import { PatientV2 } from './patient-v2.js';
import { PatientV3 } from './patient-v3.js';
import { PatientV4 } from './patient-v4.js';

export { PatientV1, PatientV2, PatientV3, PatientV4 };
export { MigrationNote, Owner } from './common.js';
export { Vaccination } from './patient-v3.js';
export { SPECIES, Species } from './patient-v4.js';

/** The shape this app version reads and writes. */
export const Patient = PatientV4;
export type Patient = PatientV4;

export const CURRENT_VERSION = 4;

export const SCHEMAS: Record<number, z.ZodType> = {
  1: PatientV1,
  2: PatientV2,
  3: PatientV3,
  4: PatientV4,
};

/** A document as stored: any version, possibly one this build does not know. */
export interface RawPatient {
  _id: string;
  _rev: number;
  schemaVersion?: number;
  [field: string]: unknown;
}
