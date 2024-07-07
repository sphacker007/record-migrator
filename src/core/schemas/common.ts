import { z } from 'zod';

/** A fact a migration step could not convert and therefore recorded instead of dropping. */
export const MigrationNote = z.object({
  type: z.string().min(1),
  detail: z.string(),
});
export type MigrationNote = z.infer<typeof MigrationNote>;

const base = {
  _id: z.string().min(1),
  _rev: z.number().int().nonnegative(),
  name: z.string(),
};
export const baseFields = base;

export const Owner = z.object({ name: z.string(), phone: z.string() });
export type Owner = z.infer<typeof Owner>;
