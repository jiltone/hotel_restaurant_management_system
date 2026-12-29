import { Controller, Get, Query } from '@nestjs/common';
import { z } from 'zod';
import type { AuditEntryDto, Paged } from '@tev/shared';
import { Can } from '../common/decorators';
import { PrismaService } from '../common/prisma.service';
import { ZodPipe } from '../common/zod.pipe';

const querySchema = z.object({
  entity: z.string().optional(),
  entityId: z.string().optional(),
  userId: z.string().uuid().optional(),
  action: z.string().optional(),
  from: z.string().datetime({ offset: true }).optional(),
  to: z.string().datetime({ offset: true }).optional(),
  cursor: z.string().regex(/^\d+$/).optional(),
  limit: z.coerce.number().int().min(1).max(200).default(50),
});

@Controller('audit-log')
export class AuditController {
  constructor(private readonly prisma: PrismaService) {}

  @Get()
  @Can('admin', 'read')
  async list(@Query(new ZodPipe(querySchema)) q: z.infer<typeof querySchema>): Promise<Paged<AuditEntryDto>> {
    const rows = await this.prisma.auditLog.findMany({
      where: {
        entity: q.entity,
        entityId: q.entityId,
        userId: q.userId,
        action: q.action ? { startsWith: q.action } : undefined,
        at: q.from || q.to ? { gte: q.from ? new Date(q.from) : undefined, lte: q.to ? new Date(q.to) : undefined } : undefined,
        id: q.cursor ? { lt: BigInt(q.cursor) } : undefined,
      },
      include: { user: { select: { username: true } } },
      orderBy: { id: 'desc' },
      take: q.limit + 1,
    });
    const page = rows.slice(0, q.limit);
    return {
      items: page.map((r) => ({
        id: r.id.toString(),
        userId: r.userId,
        username: r.user?.username ?? null,
        deviceId: r.deviceId,
        action: r.action,
        entity: r.entity,
        entityId: r.entityId,
        before: r.before,
        after: r.after,
        reason: r.reason,
        at: r.at.toISOString(),
      })),
      nextCursor: rows.length > q.limit ? page[page.length - 1].id.toString() : null,
    };
  }
}
