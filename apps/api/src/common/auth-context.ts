import type { UserRole } from '@tev/shared';

/** The authenticated caller, attached to the request by JwtAuthGuard. */
export interface AuthContext {
  userId: string;
  username: string;
  role: UserRole;
  deviceId: string;
  staffId: string | null;
}

export interface AccessTokenPayload {
  sub: string;
  usr: string;
  role: UserRole;
  did: string;
}

declare module 'express' {
  interface Request {
    auth?: AuthContext;
  }
}
