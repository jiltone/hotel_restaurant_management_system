import { BadRequestException, Body, Controller, Get, HttpCode, NotFoundException, Param, ParseUUIDPipe, Patch, Post, Query } from '@nestjs/common';
import type { HousekeepingTask, Prisma } from '@prisma/client';
import { randomUUID } from 'node:crypto';
import {
  createHkTaskSchema,
  EVENTS,
  hkTaskListSchema,
  stayoverSchema,
  updateHkTaskSchema,
  type CreateHkTaskInput,
  type HkStatus,
  type HkTask,
  type HkTaskListQuery,
  type HousekeepingTaskDto,
  type StayoverInput,
  type UpdateHkTaskInput,
  type UserRole,
} from '@tev/shared';
import { AuditService } from '../audit/audit.service';
import type { AuthContext } from '../common/auth-context';
import { Can, CurrentAuth } from '../common/decorators';
import { PrismaService } from '../common/prisma.service';
import { ZodPipe } from '../common/zod.pipe';
import { RealtimeService } from '../realtime/realtime.service';
import { fromDate, iso, toDate, toRoomDto, type Tx } from './pms.util';

const HK_AUDIENCE: UserRole[] = ['owner', 'manager', 'reception'];
const taskInclude = { room: { select: { number: true } }, assignee: { select: { fullName: true } } } satisfies Prisma.HousekeepingTaskInclude;
type TaskRow = HousekeepingTask & { room: { number: string }; assignee: { fullName: string } | null };

const toDto = (t: TaskRow): HousekeepingTaskDto => ({
  id: t.id,
  roomId: t.roomId,
  roomNumber: t.room.number,
  task: t.task as HkTask,
  status: t.status as HkStatus,
  dueDate: fromDate(t.dueDate),
  assignedTo: t.assignedTo,
  assigneeName: t.assignee?.fullName ?? null,
  completedAt: iso(t.completedAt),
  notes: t.notes,
});

/**
 * Housekeeping tasks. Check-out cleans are created automatically at check-out; reception or a
 * manager adds the rest and hands them out. Finishing a task marks the room clean/inspected.
 */
@Controller('housekeeping-tasks')
export class HousekeepingController {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly realtime: RealtimeService,
  ) {}

  @Get()
  @Can('housekeeping', 'read')
  async list(@Query(new ZodPipe(hkTaskListSchema)) q: HkTaskListQuery): Promise<HousekeepingTaskDto[]> {
    const tasks = await this.prisma.housekeepingTask.findMany({
      where: {
        ...(q.date ? { dueDate: { lte: toDate(q.date) } } : {}),
        ...(q.assignedTo ? { assignedTo: q.assignedTo } : {}),
        ...(q.status ? { status: q.status } : q.openOnly === 'true' ? { status: { in: ['pending', 'in_progress'] } } : {}),
      },
      include: taskInclude,
      orderBy: [{ dueDate: 'asc' }, { createdAt: 'asc' }],
      take: 300,
    });
    return tasks.map(toDto);
  }

  @Post()
  @Can('housekeeping', 'write')
  async create(@CurrentAuth() actor: AuthContext, @Body(new ZodPipe(createHkTaskSchema)) body: CreateHkTaskInput) {
    const dto = await this.prisma.$transaction(async (tx) => {
      const room = await tx.room.findUnique({ where: { id: body.roomId } });
      if (!room || room.archivedAt) throw new NotFoundException('Room not found');
      await this.checkAssignee(tx, body.assignedTo);
      if (body.task === 'stayover_service') {
        const dup = await tx.housekeepingTask.findFirst({ where: { roomId: body.roomId, task: 'stayover_service', dueDate: toDate(body.dueDate) } });
        if (dup) throw new BadRequestException(`Room ${room.number} already has a stay-over task that day`);
      }
      const t = await tx.housekeepingTask.create({
        data: {
          id: body.id ?? randomUUID(),
          roomId: body.roomId,
          task: body.task,
          dueDate: toDate(body.dueDate),
          assignedTo: body.assignedTo ?? null,
          notes: body.notes ?? null,
          createdBy: actor.userId,
        },
        include: taskInclude,
      });
      // A repair takes the room out of service until the task is done.
      if (body.task === 'repair') {
        await tx.room.update({ where: { id: room.id }, data: { housekeepingStatus: 'out_of_order', version: { increment: 1 } } });
      }
      const d = toDto(t);
      await this.audit.record({ actor, action: 'housekeeping_task.create', entity: 'housekeeping_tasks', entityId: t.id, after: d }, tx);
      return d;
    });
    this.announce(dto);
    if (dto.task === 'repair') await this.roomChanged(dto.roomId);
    return dto;
  }

  /** A stay-over service for every room with a guest staying through `date` (not arrival or departure day). */
  @Post('stayover')
  @Can('housekeeping', 'write')
  @HttpCode(200)
  async stayover(@CurrentAuth() actor: AuthContext, @Body(new ZodPipe(stayoverSchema)) body: StayoverInput) {
    const day = toDate(body.date);
    const result = await this.prisma.$transaction(async (tx) => {
      const stays = await tx.reservationRoom.findMany({
        where: { roomId: { not: null }, reservation: { status: 'checked_in' }, startDate: { lt: day }, endDate: { gt: day } },
        select: { roomId: true },
      });
      const roomIds = [...new Set(stays.map((s) => s.roomId!))];
      const existing = await tx.housekeepingTask.findMany({ where: { roomId: { in: roomIds }, task: 'stayover_service', dueDate: day }, select: { roomId: true } });
      const have = new Set(existing.map((e) => e.roomId));
      const todo = roomIds.filter((id) => !have.has(id));
      if (todo.length) {
        await tx.housekeepingTask.createMany({
          data: todo.map((roomId) => ({ id: randomUUID(), roomId, task: 'stayover_service', dueDate: day, createdBy: actor.userId })),
          skipDuplicates: true,
        });
      }
      await this.audit.record({ actor, action: 'housekeeping_task.stayover', entity: 'housekeeping_tasks', after: { date: body.date, created: todo.length } }, tx);
      return { created: todo.length, alreadyThere: have.size };
    });
    if (result.created) this.realtime.emit({ roles: HK_AUDIENCE }, EVENTS.housekeepingTasksChanged, { date: body.date });
    return result;
  }

  @Patch(':id')
  @Can('housekeeping', 'write')
  async update(@CurrentAuth() actor: AuthContext, @Param('id', ParseUUIDPipe) id: string, @Body(new ZodPipe(updateHkTaskSchema)) body: UpdateHkTaskInput) {
    const result = await this.prisma.$transaction(async (tx) => {
      const before = await tx.housekeepingTask.findUniqueOrThrow({ where: { id } });
      await this.checkAssignee(tx, body.assignedTo);
      const done = body.status === 'done' || body.status === 'inspected';
      const task = await tx.housekeepingTask.update({
        where: { id },
        data: {
          status: body.status,
          assignedTo: body.assignedTo,
          notes: body.notes,
          dueDate: body.dueDate ? toDate(body.dueDate) : undefined,
          completedAt: done ? (before.completedAt ?? new Date()) : body.status ? null : undefined,
        },
        include: taskInclude,
      });
      let roomUpdated = false;
      if (done) {
        await tx.room.update({
          where: { id: task.roomId },
          data: { housekeepingStatus: body.status === 'inspected' ? 'inspected' : 'clean', version: { increment: 1 } },
        });
        roomUpdated = true;
      }
      await this.audit.record({ actor, action: 'housekeeping_task.update', entity: 'housekeeping_tasks', entityId: id, before, after: task }, tx);
      return { dto: toDto(task), roomUpdated };
    });
    this.announce(result.dto);
    if (result.roomUpdated) await this.roomChanged(result.dto.roomId);
    return result.dto;
  }

  private async checkAssignee(tx: Tx, staffId: string | null | undefined) {
    if (!staffId) return;
    const s = await tx.staff.findUnique({ where: { id: staffId } });
    if (!s) throw new NotFoundException('Staff member not found');
    if (s.archivedAt) throw new BadRequestException(`${s.fullName} is archived`);
  }

  private announce(t: HousekeepingTaskDto) {
    this.realtime.emit({ roles: HK_AUDIENCE }, EVENTS.housekeepingTasksChanged, t, t.id);
  }

  private async roomChanged(roomId: string) {
    const room = await this.prisma.room.findUniqueOrThrow({ where: { id: roomId }, include: { roomType: true } });
    this.realtime.emit({ roles: HK_AUDIENCE }, EVENTS.roomHousekeepingChanged, toRoomDto(room), room.id);
  }
}
