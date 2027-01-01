import { BadRequestException, Body, Controller, Delete, Get, HttpCode, NotFoundException, Param, ParseUUIDPipe, Patch, Post, Query } from '@nestjs/common';
import type { Shift } from '@prisma/client';
import { randomUUID } from 'node:crypto';
import {
  addDays,
  copyWeekSchema,
  createShiftSchema,
  EVENTS,
  hoursBetween,
  nightsBetween,
  shiftListSchema,
  updateShiftSchema,
  weekStart,
  zonedInstant,
  type CopyWeekInput,
  type CreateShiftInput,
  type ShiftDto,
  type ShiftListQuery,
  type UpdateShiftInput,
} from '@tev/shared';
import { AuditService } from '../audit/audit.service';
import type { AuthContext } from '../common/auth-context';
import { Can, CurrentAuth } from '../common/decorators';
import { PrismaService } from '../common/prisma.service';
import { ZodPipe } from '../common/zod.pipe';
import { RealtimeService } from '../realtime/realtime.service';
import { SettingsService } from '../settings/settings.service';
import { localParts, ownScope, STAFF_AUDIENCE, type Tx } from './staff.util';

type ShiftRow = Shift & { staff: { fullName: string } };

export function toShiftDto(s: ShiftRow, tz: string): ShiftDto {
  const start = localParts(tz, s.startsAt);
  return {
    id: s.id,
    staffId: s.staffId,
    staffName: s.staff.fullName,
    date: start.date,
    start: start.time,
    end: localParts(tz, s.endsAt).time,
    startsAt: s.startsAt.toISOString(),
    endsAt: s.endsAt.toISOString(),
    hours: hoursBetween(s.startsAt, s.endsAt),
    roleNote: s.roleNote,
  };
}

/** Start/end instants for a shift on a local date; an end at or before the start is the next day. */
export function shiftTimes(date: string, start: string, end: string, tz: string) {
  const startsAt = zonedInstant(date, start, tz);
  const endsAt = zonedInstant(end <= start ? addDays(date, 1) : date, end, tz);
  return { startsAt, endsAt };
}

/** Shifts (the rota). Managers plan them; everyone else sees their own. */
@Controller('shifts')
export class ShiftsController {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly realtime: RealtimeService,
    private readonly settings: SettingsService,
  ) {}

  private tz = async () => (await this.settings.getAll()).timezone;

  @Get()
  @Can('staff', 'read')
  async list(@CurrentAuth() actor: AuthContext, @Query(new ZodPipe(shiftListSchema)) q: ShiftListQuery): Promise<ShiftDto[]> {
    const scope = ownScope(actor);
    if (!scope) return [];
    if (q.to < q.from) throw new BadRequestException('"to" is before "from"');
    if (nightsBetween(q.from, q.to) > 62) throw new BadRequestException('Ask for at most two months at a time');
    const tz = await this.tz();
    const rows = await this.prisma.shift.findMany({
      where: {
        ...(q.staffId ? { staffId: q.staffId } : {}),
        ...scope,
        startsAt: { gte: zonedInstant(q.from, '00:00', tz), lt: zonedInstant(addDays(q.to, 1), '00:00', tz) },
      },
      include: { staff: { select: { fullName: true } } },
      orderBy: [{ startsAt: 'asc' }],
    });
    return rows.map((s) => toShiftDto(s, tz));
  }

  @Post()
  @Can('staff', 'write')
  async create(@CurrentAuth() actor: AuthContext, @Body(new ZodPipe(createShiftSchema)) body: CreateShiftInput) {
    const tz = await this.tz();
    const dto = await this.prisma.$transaction(async (tx) => {
      await this.activeStaff(tx, body.staffId);
      const s = await tx.shift.create({
        data: { id: body.id ?? randomUUID(), staffId: body.staffId, ...shiftTimes(body.date, body.start, body.end, tz), roleNote: body.roleNote ?? null },
        include: { staff: { select: { fullName: true } } },
      });
      const d = toShiftDto(s, tz);
      await this.audit.record({ actor, action: 'shift.create', entity: 'shifts', entityId: s.id, after: d }, tx);
      return d;
    });
    this.announce(dto.date);
    return dto;
  }

  @Patch(':id')
  @Can('staff', 'write')
  async update(@CurrentAuth() actor: AuthContext, @Param('id', ParseUUIDPipe) id: string, @Body(new ZodPipe(updateShiftSchema)) body: UpdateShiftInput) {
    const tz = await this.tz();
    const dto = await this.prisma.$transaction(async (tx) => {
      const before = await tx.shift.findUniqueOrThrow({ where: { id }, include: { staff: { select: { fullName: true } } } });
      const was = toShiftDto(before, tz);
      const times = shiftTimes(body.date ?? was.date, body.start ?? was.start, body.end ?? was.end, tz);
      const s = await tx.shift.update({
        where: { id },
        data: { ...times, roleNote: body.roleNote === undefined ? undefined : body.roleNote },
        include: { staff: { select: { fullName: true } } },
      });
      const d = toShiftDto(s, tz);
      await this.audit.record({ actor, action: 'shift.update', entity: 'shifts', entityId: id, before: was, after: d }, tx);
      return d;
    });
    this.announce(dto.date);
    return dto;
  }

  @Delete(':id')
  @Can('staff', 'write')
  @HttpCode(204)
  async remove(@CurrentAuth() actor: AuthContext, @Param('id', ParseUUIDPipe) id: string) {
    const tz = await this.tz();
    const date = await this.prisma.$transaction(async (tx) => {
      const before = await tx.shift.findUniqueOrThrow({ where: { id }, include: { staff: { select: { fullName: true } } } });
      await tx.shift.delete({ where: { id } });
      const was = toShiftDto(before, tz);
      await this.audit.record({ actor, action: 'shift.delete', entity: 'shifts', entityId: id, before: was }, tx);
      return was.date;
    });
    this.announce(date);
  }

  /** Copy a week's rota onto another week. Shifts that would clash with one already there are skipped. */
  @Post('copy-week')
  @Can('staff', 'write')
  @HttpCode(200)
  async copyWeek(@CurrentAuth() actor: AuthContext, @Body(new ZodPipe(copyWeekSchema)) body: CopyWeekInput) {
    if (weekStart(body.fromWeek) !== body.fromWeek || weekStart(body.toWeek) !== body.toWeek) {
      throw new BadRequestException('Weeks start on a Monday');
    }
    if (body.fromWeek === body.toWeek) throw new BadRequestException('Pick a different week to copy to');
    const tz = await this.tz();
    const shiftDays = nightsBetween(body.fromWeek, body.toWeek);
    const result = await this.prisma.$transaction(async (tx) => {
      const source = await tx.shift.findMany({
        where: {
          startsAt: { gte: zonedInstant(body.fromWeek, '00:00', tz), lt: zonedInstant(addDays(body.fromWeek, 7), '00:00', tz) },
          staff: { archivedAt: null },
        },
        include: { staff: { select: { fullName: true } } },
        orderBy: { startsAt: 'asc' },
      });
      let copied = 0;
      let skipped = 0;
      for (const s of source) {
        const d = toShiftDto(s, tz);
        const times = shiftTimes(addDays(d.date, shiftDays), d.start, d.end, tz);
        const clash = await tx.shift.findFirst({
          where: { staffId: s.staffId, startsAt: { lt: times.endsAt }, endsAt: { gt: times.startsAt } },
          select: { id: true },
        });
        if (clash) {
          skipped++;
          continue;
        }
        await tx.shift.create({ data: { id: randomUUID(), staffId: s.staffId, ...times, roleNote: s.roleNote } });
        copied++;
      }
      await this.audit.record({ actor, action: 'shift.copy_week', entity: 'shifts', after: { ...body, copied, skipped } }, tx);
      return { copied, skipped };
    });
    this.announce(body.toWeek);
    return result;
  }

  private async activeStaff(tx: Tx, staffId: string) {
    const s = await tx.staff.findUnique({ where: { id: staffId } });
    if (!s) throw new NotFoundException('Staff member not found');
    if (s.archivedAt) throw new BadRequestException(`${s.fullName} is archived`);
    return s;
  }

  private announce(date: string) {
    this.realtime.emit({ roles: STAFF_AUDIENCE }, EVENTS.shiftsChanged, { week: weekStart(date) });
  }
}
