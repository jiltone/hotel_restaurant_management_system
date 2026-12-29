import { z } from 'zod';
import { USER_ROLES } from '../roles';

const password = z.string().min(8, 'Password must be at least 8 characters').max(256);
const pin = z.string().regex(/^\d{4,6}$/, 'PIN must be 4–6 digits');

export const createUserSchema = z.object({
  id: z.string().uuid().optional(),
  username: z
    .string()
    .trim()
    .min(3)
    .max(64)
    .regex(/^[a-z0-9._-]+$/i, 'Letters, numbers, dot, dash, underscore only'),
  password,
  pin: pin.optional(),
  role: z.enum(USER_ROLES),
  staffId: z.string().uuid().nullable().optional(),
});
export type CreateUserInput = z.infer<typeof createUserSchema>;

export const updateUserSchema = z.object({
  password: password.optional(),
  pin: pin.nullable().optional(),
  role: z.enum(USER_ROLES).optional(),
  staffId: z.string().uuid().nullable().optional(),
  isActive: z.boolean().optional(),
});
export type UpdateUserInput = z.infer<typeof updateUserSchema>;

export interface UserDto {
  id: string;
  username: string;
  role: (typeof USER_ROLES)[number];
  staffId: string | null;
  isActive: boolean;
  hasPin: boolean;
  lastLoginAt: string | null;
  createdAt: string;
}
