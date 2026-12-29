import { CanActivate, ExecutionContext, Injectable, UnauthorizedException } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { JwtService } from '@nestjs/jwt';
import type { Request } from 'express';
import { IS_PUBLIC } from './decorators';
import { AccessTokenPayload, AuthContext } from './auth-context';
import { PrismaService } from './prisma.service';

/**
 * Global guard: every route needs a valid access token unless marked @Public().
 * Also re-checks that the user is still active and the device is not revoked, so
 * deactivating a user or revoking a terminal takes effect immediately.
 */
@Injectable()
export class JwtAuthGuard implements CanActivate {
  constructor(
    private readonly reflector: Reflector,
    private readonly jwt: JwtService,
    private readonly prisma: PrismaService,
  ) {}

  async canActivate(ctx: ExecutionContext): Promise<boolean> {
    const isPublic = this.reflector.getAllAndOverride<boolean>(IS_PUBLIC, [
      ctx.getHandler(),
      ctx.getClass(),
    ]);
    if (isPublic) return true;

    const req = ctx.switchToHttp().getRequest<Request>();
    const header = req.headers.authorization ?? '';
    const [scheme, token] = header.split(' ');
    if (scheme !== 'Bearer' || !token) throw new UnauthorizedException('Missing access token');

    req.auth = await verifyAccessToken(token, this.jwt, this.prisma);
    return true;
  }
}

/** Shared with the WebSocket gateway. */
export async function verifyAccessToken(
  token: string,
  jwt: JwtService,
  prisma: PrismaService,
): Promise<AuthContext> {
  let payload: AccessTokenPayload;
  try {
    payload = await jwt.verifyAsync<AccessTokenPayload>(token);
  } catch {
    throw new UnauthorizedException('Invalid or expired access token');
  }
  const [user, device] = await Promise.all([
    prisma.user.findUnique({
      where: { id: payload.sub },
      select: { id: true, username: true, role: true, isActive: true, staffId: true },
    }),
    prisma.device.findUnique({ where: { id: payload.did }, select: { revokedAt: true } }),
  ]);
  if (!user || !user.isActive) throw new UnauthorizedException('User is inactive');
  if (!device || device.revokedAt) throw new UnauthorizedException('Device has been revoked');
  return {
    userId: user.id,
    username: user.username,
    // Use the current role from the DB, not the (possibly stale) one in the token.
    role: user.role,
    deviceId: payload.did,
    staffId: user.staffId,
  };
}
