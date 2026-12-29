import { Body, Controller, Delete, Get, HttpCode, Param, ParseUUIDPipe, Post } from '@nestjs/common';
import type { Device } from '@prisma/client';
import { registerDeviceSchema, type DeviceDto, type RegisterDeviceInput } from '@tev/shared';
import { AuditService } from '../audit/audit.service';
import type { AuthContext } from '../common/auth-context';
import { Can, CurrentAuth } from '../common/decorators';
import { PrismaService } from '../common/prisma.service';
import { ZodPipe } from '../common/zod.pipe';

const toDto = (d: Device): DeviceDto => ({
  id: d.id,
  name: d.name,
  kind: d.kind as DeviceDto['kind'],
  lastSeenAt: d.lastSeenAt?.toISOString() ?? null,
  revokedAt: d.revokedAt?.toISOString() ?? null,
  createdAt: d.createdAt.toISOString(),
});

@Controller('devices')
export class DevicesController {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
  ) {}

  @Get()
  @Can('admin', 'read')
  async list(): Promise<DeviceDto[]> {
    const rows = await this.prisma.device.findMany({ orderBy: [{ revokedAt: 'asc' }, { name: 'asc' }] });
    return rows.map(toDto);
  }

  /** Pre-register a terminal (devices also self-register on first password login). */
  @Post()
  @Can('admin', 'write')
  async register(
    @CurrentAuth() actor: AuthContext,
    @Body(new ZodPipe(registerDeviceSchema)) body: RegisterDeviceInput,
  ): Promise<DeviceDto> {
    const d = await this.prisma.device.create({ data: body });
    await this.audit.record({ actor, action: 'device.register', entity: 'devices', entityId: d.id, after: toDto(d) });
    return toDto(d);
  }

  /** Revoke a terminal: its sessions end immediately and it can no longer sign in. */
  @Delete(':id')
  @HttpCode(200)
  @Can('admin', 'write')
  async revoke(@CurrentAuth() actor: AuthContext, @Param('id', ParseUUIDPipe) id: string): Promise<DeviceDto> {
    const d = await this.prisma.$transaction(async (tx) => {
      const before = await tx.device.findUniqueOrThrow({ where: { id } });
      const updated = before.revokedAt
        ? before
        : await tx.device.update({ where: { id }, data: { revokedAt: new Date() } });
      await tx.refreshToken.updateMany({ where: { deviceId: id, revokedAt: null }, data: { revokedAt: new Date() } });
      await this.audit.record(
        { actor, action: 'device.revoke', entity: 'devices', entityId: id, before: toDto(before), after: toDto(updated) },
        tx,
      );
      return updated;
    });
    return toDto(d);
  }
}
