import { Body, Controller, Get, Param, ParseUUIDPipe, Patch, Query } from '@nestjs/common';
import { z } from 'zod';
import { EVENTS, isoDate } from '@tev/shared';
import { AuditService } from '../audit/audit.service';
import type { AuthContext } from '../common/auth-context';
import { Can, CurrentAuth } from '../common/decorators';
import { PrismaService } from '../common/prisma.service';
import { ZodPipe } from '../common/zod.pipe';
import { RealtimeService } from '../realtime/realtime.service';
import { fromDate, iso, toDate, toRoomDto } from './pms.util';

const TASK_STATUSES = ['pending', 'in_progress', 'done', 'inspected'] as const;
const listQuery = z.object({ date: isoDate.optional(), status: z.enum(TASK_STATUSES).optional(), openOnly: z.enum(['true', 'false']).optional() });
const updateTask = z.object({
  status: z.enum(TASK_STATUSES).optional(),
  assignedTo: z.string().uuid().nullable().optional(),
  notes: z.string().trim().max(1000).nullable().optional(),
});

/** Housekeeping tasks (created automatically at check-out). Finishing a task updates the room. */
@Controller('housekeeping-tasks')
export class HousekeepingController {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly realtime: RealtimeService,
  ) {}

  @Get()
  @Can('housekeeping', 'read')
  async list(@Query(new ZodPipe(listQuery)) q: z.infer<typeof listQuery>) {
    const tasks = await this.prisma.housekeepingTask.findMany({
      where: {
        ...(q.date ? { dueDate: { lte: toDate(q.date) } } : {}),
        ...(q.status ? { status: q.status } : q.openOnly === 'true' ? { status: { in: ['pending', 'in_progress'] } } : {}),
      },
      include: { room: true, assignee: true },
      orderBy: [{ dueDate: 'asc' }, { createdAt: 'asc' }],
      take: 200,
    });
    return tasks.map((t) => ({
      id: t.id,
      roomId: t.roomId,
      roomNumber: t.room.number,
      task: t.task,
      status: t.status,
      dueDate: fromDate(t.dueDate),
      assignedTo: t.assignedTo,
      assigneeName: t.assignee?.fullName ?? null,
      completedAt: iso(t.completedAt),
      notes: t.notes,
    }));
  }

  @Patch(':id')
  @Can('housekeeping', 'write')
  async update(
    @CurrentAuth() actor: AuthContext,
    @Param('id', ParseUUIDPipe) id: string,
    @Body(new ZodPipe(updateTask)) body: z.infer<typeof updateTask>,
  ) {
    const result = await this.prisma.$transaction(async (tx) => {
      const before = await tx.housekeepingTask.findUniqueOrThrow({ where: { id } });
      const done = body.status === 'done' || body.status === 'inspected';
      const task = await tx.housekeepingTask.update({
        where: { id },
        data: { ...body, completedAt: done ? (before.completedAt ?? new Date()) : body.status ? null : undefined },
      });
      let room = null;
      if (done) {
        room = await tx.room.update({
          where: { id: task.roomId },
          data: { housekeepingStatus: body.status === 'inspected' ? 'inspected' : 'clean', version: { increment: 1 } },
          include: { roomType: true },
        });
      }
      await this.audit.record({ actor, action: 'housekeeping_task.update', entity: 'housekeeping_tasks', entityId: id, before, after: task }, tx);
      return { task, room };
    });
    if (result.room) {
      this.realtime.emit({ roles: ['owner', 'manager', 'reception'] }, EVENTS.roomHousekeepingChanged, toRoomDto(result.room), result.room.id);
    }
    return { id: result.task.id, status: result.task.status };
  }
}
