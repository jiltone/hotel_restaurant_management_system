import { ForbiddenException, Injectable, UnauthorizedException } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import type { AuthUser, LoginInput, PinLoginInput, TokenPair } from '@tev/shared';
import { config } from '../config';
import type { AccessTokenPayload } from '../common/auth-context';
import { PrismaService } from '../common/prisma.service';
import { AuditService } from '../audit/audit.service';
import { verifySecret } from './passwords';

const sha256 = (s: string) => createHash('sha256').update(s).digest('hex');

type UserRow = {
  id: string;
  username: string;
  role: AuthUser['role'];
  staffId: string | null;
  staff?: { fullName: string } | null;
};

@Injectable()
export class AuthService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly jwt: JwtService,
    private readonly audit: AuditService,
  ) {}

  async login(input: LoginInput): Promise<TokenPair> {
    const user = await this.prisma.user.findUnique({
      where: { username: input.username.toLowerCase() },
      include: { staff: { select: { fullName: true } } },
    });
    const ok = await verifySecret(user?.passwordHash, input.password);
    if (!user || !ok || !user.isActive) throw new UnauthorizedException('Invalid username or password');

    // First password login from a terminal registers it; revoked terminals stay locked out.
    const device = await this.prisma.device.findUnique({ where: { id: input.deviceId } });
    if (device?.revokedAt) throw new ForbiddenException('This device has been revoked');
    if (!device) {
      await this.prisma.device.create({
        data: {
          id: input.deviceId,
          name: input.deviceName ?? 'Unnamed device',
          kind: input.deviceKind ?? 'desktop',
        },
      });
      await this.audit.record({
        actor: { userId: user.id, username: user.username, role: user.role, deviceId: input.deviceId, staffId: user.staffId },
        action: 'device.register',
        entity: 'devices',
        entityId: input.deviceId,
        after: { name: input.deviceName, kind: input.deviceKind ?? 'desktop' },
      });
    }
    return this.issue(user, input.deviceId, 'password');
  }

  /** Quick user switch on a shared, already-registered terminal. */
  async pinLogin(input: PinLoginInput): Promise<TokenPair> {
    const device = await this.prisma.device.findUnique({ where: { id: input.deviceId } });
    if (!device || device.revokedAt) {
      throw new ForbiddenException('PIN login is only allowed on a registered device');
    }
    const user = await this.prisma.user.findUnique({
      where: { username: input.username.toLowerCase() },
      include: { staff: { select: { fullName: true } } },
    });
    const ok = await verifySecret(user?.pinHash, input.pin);
    if (!user || !ok || !user.isActive) throw new UnauthorizedException('Invalid username or PIN');
    return this.issue(user, input.deviceId, 'pin');
  }

  /**
   * Rotate a refresh token. Presenting a token that was already rotated (or revoked)
   * means it may have been stolen, so the whole rotation family is revoked.
   */
  async refresh(refreshToken: string): Promise<TokenPair> {
    const row = await this.prisma.refreshToken.findUnique({
      where: { tokenHash: sha256(refreshToken) },
      include: {
        user: { include: { staff: { select: { fullName: true } } } },
        device: true,
      },
    });
    if (!row) throw new UnauthorizedException('Invalid refresh token');

    if (row.revokedAt) {
      await this.revokeFamily(row.familyId);
      throw new UnauthorizedException('Refresh token reuse detected; please sign in again');
    }
    if (row.expiresAt < new Date()) throw new UnauthorizedException('Refresh token expired');
    if (!row.user.isActive) throw new UnauthorizedException('User is inactive');
    if (row.device.revokedAt) throw new UnauthorizedException('Device has been revoked');

    const newId = randomUUID();
    // Claim the old token atomically; a concurrent refresh with the same token loses.
    const claimed = await this.prisma.refreshToken.updateMany({
      where: { id: row.id, revokedAt: null },
      data: { revokedAt: new Date(), replacedBy: newId },
    });
    if (claimed.count === 0) {
      await this.revokeFamily(row.familyId);
      throw new UnauthorizedException('Refresh token reuse detected; please sign in again');
    }
    return this.issue(row.user, row.deviceId, 'refresh', { familyId: row.familyId, id: newId });
  }

  async logout(refreshToken: string): Promise<void> {
    await this.prisma.refreshToken.updateMany({
      where: { tokenHash: sha256(refreshToken), revokedAt: null },
      data: { revokedAt: new Date() },
    });
  }

  async me(userId: string): Promise<AuthUser> {
    const user = await this.prisma.user.findUniqueOrThrow({
      where: { id: userId },
      include: { staff: { select: { fullName: true } } },
    });
    return toAuthUser(user);
  }

  private async revokeFamily(familyId: string) {
    await this.prisma.refreshToken.updateMany({
      where: { familyId, revokedAt: null },
      data: { revokedAt: new Date() },
    });
  }

  private async issue(
    user: UserRow,
    deviceId: string,
    via: 'password' | 'pin' | 'refresh',
    rotation?: { familyId: string; id: string },
  ): Promise<TokenPair> {
    const now = Date.now();
    const accessExp = new Date(now + config.accessTokenTtlSeconds * 1000);
    const refreshExp = new Date(now + config.refreshTokenTtlDays * 86_400_000);
    const payload: AccessTokenPayload = { sub: user.id, usr: user.username, role: user.role, did: deviceId };
    const accessToken = await this.jwt.signAsync(payload, { expiresIn: config.accessTokenTtlSeconds });
    const refreshToken = randomBytes(32).toString('base64url');

    await this.prisma.refreshToken.create({
      data: {
        id: rotation?.id ?? randomUUID(),
        userId: user.id,
        deviceId,
        familyId: rotation?.familyId ?? randomUUID(),
        tokenHash: sha256(refreshToken),
        expiresAt: refreshExp,
      },
    });
    await this.prisma.device.update({ where: { id: deviceId }, data: { lastSeenAt: new Date() } });
    if (via !== 'refresh') {
      await this.prisma.user.update({ where: { id: user.id }, data: { lastLoginAt: new Date() } });
    }

    return {
      accessToken,
      accessTokenExpiresAt: accessExp.toISOString(),
      refreshToken,
      refreshTokenExpiresAt: refreshExp.toISOString(),
      user: toAuthUser(user),
    };
  }
}

function toAuthUser(u: UserRow): AuthUser {
  return {
    id: u.id,
    username: u.username,
    role: u.role,
    staffId: u.staffId,
    fullName: u.staff?.fullName ?? null,
  };
}
