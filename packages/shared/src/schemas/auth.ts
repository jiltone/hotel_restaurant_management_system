import { z } from 'zod';
import { USER_ROLES } from '../roles';

export const loginSchema = z.object({
  username: z.string().trim().min(1).max(64),
  password: z.string().min(1).max(256),
  deviceId: z.string().uuid(),
  /** Used to auto-register the device on its first password login. */
  deviceName: z.string().trim().min(1).max(100).optional(),
  deviceKind: z.enum(['desktop', 'mobile']).optional(),
});
export type LoginInput = z.infer<typeof loginSchema>;

export const pinLoginSchema = z.object({
  username: z.string().trim().min(1).max(64),
  pin: z.string().regex(/^\d{4,6}$/),
  deviceId: z.string().uuid(),
});
export type PinLoginInput = z.infer<typeof pinLoginSchema>;

export const refreshSchema = z.object({
  refreshToken: z.string().min(20),
});
export type RefreshInput = z.infer<typeof refreshSchema>;

export const authUserSchema = z.object({
  id: z.string().uuid(),
  username: z.string(),
  role: z.enum(USER_ROLES),
  staffId: z.string().uuid().nullable(),
  fullName: z.string().nullable(),
});
export type AuthUser = z.infer<typeof authUserSchema>;

export interface TokenPair {
  accessToken: string;
  accessTokenExpiresAt: string;
  refreshToken: string;
  refreshTokenExpiresAt: string;
  user: AuthUser;
}
