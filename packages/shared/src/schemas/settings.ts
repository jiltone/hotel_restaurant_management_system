import { z } from 'zod';

const pct = z.number().min(0).max(100);
const time = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'Use HH:mm');

/** Every known setting key with its validator. Unknown keys are rejected. */
export const settingsSchema = z.object({
  service_charge_pct: pct,
  vat_pct: pct,
  sscl_pct: pct,
  prices_tax_inclusive: z.boolean(),
  check_in_time: time,
  check_out_time: time,
  night_audit_time: time,
  discount_limit_pct: pct,
  /** A stock count line differing from the system by more than this is flagged. */
  stock_count_tolerance_pct: pct,
  /** Hours worked in one day beyond this count as overtime on the payroll summary. */
  overtime_daily_hours: z.number().min(1).max(24),
  timezone: z.string().min(1),
  currency: z.string().length(3),
  property_name: z.string().min(1).max(200),
});
export type Settings = z.infer<typeof settingsSchema>;

export const updateSettingsSchema = settingsSchema.partial().strict();
export type UpdateSettingsInput = z.infer<typeof updateSettingsSchema>;

export const DEFAULT_SETTINGS: Settings = {
  service_charge_pct: 10,
  vat_pct: 0,
  sscl_pct: 0,
  prices_tax_inclusive: false,
  check_in_time: '14:00',
  check_out_time: '11:00',
  night_audit_time: '02:00',
  discount_limit_pct: 10,
  stock_count_tolerance_pct: 2,
  overtime_daily_hours: 8,
  timezone: 'Asia/Colombo',
  currency: 'LKR',
  property_name: 'Thattagala Ella Nature Villa',
};
