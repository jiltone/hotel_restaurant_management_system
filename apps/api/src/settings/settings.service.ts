import { Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { DEFAULT_SETTINGS, settingsSchema, type Settings, type UpdateSettingsInput } from '@tev/shared';
import { PrismaService } from '../common/prisma.service';

@Injectable()
export class SettingsService {
  constructor(private readonly prisma: PrismaService) {}

  /** Stored values merged over defaults; invalid stored values fall back to defaults. */
  async getAll(tx: Prisma.TransactionClient | PrismaService = this.prisma): Promise<Settings> {
    const rows = await tx.setting.findMany();
    const merged: Record<string, unknown> = { ...DEFAULT_SETTINGS };
    for (const r of rows) {
      if (r.key in DEFAULT_SETTINGS) merged[r.key] = r.value;
    }
    const parsed = settingsSchema.safeParse(merged);
    return parsed.success ? parsed.data : DEFAULT_SETTINGS;
  }

  async update(patch: UpdateSettingsInput, tx: Prisma.TransactionClient) {
    for (const [key, value] of Object.entries(patch)) {
      if (value === undefined) continue;
      await tx.setting.upsert({
        where: { key },
        create: { key, value: value as Prisma.InputJsonValue },
        update: { value: value as Prisma.InputJsonValue },
      });
    }
  }
}
