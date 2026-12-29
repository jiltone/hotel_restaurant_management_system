import { z } from 'zod';

const money = z.number().nonnegative().max(9_999_999_999.99);

export const createStaffSchema = z.object({
  id: z.string().uuid().optional(),
  fullName: z.string().trim().min(1).max(200),
  phone: z.string().trim().max(32).nullable().optional(),
  nic: z.string().trim().max(32).nullable().optional(),
  position: z.string().trim().max(100).nullable().optional(),
  hourlyRate: money.nullable().optional(),
  monthlySalary: money.nullable().optional(),
  joinedOn: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/)
    .nullable()
    .optional(),
});
export type CreateStaffInput = z.infer<typeof createStaffSchema>;

export const updateStaffSchema = createStaffSchema.omit({ id: true }).partial().extend({
  archived: z.boolean().optional(),
});
export type UpdateStaffInput = z.infer<typeof updateStaffSchema>;

export interface StaffDto {
  id: string;
  fullName: string;
  phone: string | null;
  nic: string | null;
  position: string | null;
  hourlyRate: string | null;
  monthlySalary: string | null;
  joinedOn: string | null;
  archivedAt: string | null;
}
