import { Body, Controller, Get, Patch } from '@nestjs/common';
import { EVENTS, updateSettingsSchema, type Settings, type UpdateSettingsInput } from '@tev/shared';
import { AuditService } from '../audit/audit.service';
import type { AuthContext } from '../common/auth-context';
import { Can, CurrentAuth } from '../common/decorators';
import { PrismaService } from '../common/prisma.service';
import { ZodPipe } from '../common/zod.pipe';
import { RealtimeService } from '../realtime/realtime.service';
import { SettingsService } from './settings.service';

@Controller('settings')
export class SettingsController {
  constructor(
    private readonly prisma: PrismaService,
    private readonly settings: SettingsService,
    private readonly audit: AuditService,
    private readonly realtime: RealtimeService,
  ) {}

  /** Any signed-in user can read settings (POS needs taxes, reception needs times). */
  @Get()
  get(): Promise<Settings> {
    return this.settings.getAll();
  }

  @Patch()
  @Can('admin', 'write')
  async update(
    @CurrentAuth() actor: AuthContext,
    @Body(new ZodPipe(updateSettingsSchema)) body: UpdateSettingsInput,
  ): Promise<Settings> {
    const result = await this.prisma.$transaction(async (tx) => {
      const before = await this.settings.getAll(tx);
      await this.settings.update(body, tx);
      const after = await this.settings.getAll(tx);
      const changedBefore = Object.fromEntries(Object.keys(body).map((k) => [k, before[k as keyof Settings]]));
      await this.audit.record(
        { actor, action: 'settings.update', entity: 'settings', before: changedBefore, after: body },
        tx,
      );
      return after;
    });
    this.realtime.emit({ all: true }, EVENTS.settingsUpdated, result);
    return result;
  }
}
