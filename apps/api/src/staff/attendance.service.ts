import { BadRequestException, ConflictException, ForbiddenException, HttpException, HttpStatus, Injectable, NotFoundException } from '@nestjs/common';
import type { Attendance, Shift } from '@prisma/client';
import { randomUUID } from 'node:crypto';
import {
  addDays,
  EVENTS,
  formatDate,
  hoursBetween,
  localDate,
  localTime,
  MISSING_CLOCK_OUT_HOURS,
  nightsBetween,
  zonedInstant,
  type AttendanceDto,
  type AttendanceListQuery,
  type ClockInput,
  type ClockResultDto,
  type CreateAttendanceInput,
  type DeleteAttendanceInput,
  type TimeClockStaffDto,
  type UpdateAttendanceInput,
} from '@tev/shared';
import { AuditService } from '../audit/audit.service';
import { verifySecret } from '../auth/passwords';
import type { AuthContext } from '../common/auth-context';
import { PrismaService } from '../common/prisma.service';
import { RealtimeService } from '../realtime/realtime.service';
import { SettingsService } from '../settings/settings.service';
import { MANAGER_AUDIENCE, ownScope, STAFF_AUDIENCE, type Tx } from './staff.util';

/** A clock-in this close to a shift's start (either side) belongs to that shift. */
const SHIFT_MATCH_MS = 6 * 3_600_000;
/** Clocking in this many minutes after the shift start counts as late. */
export const LATE_GRACE_MIN = 5;
/** Wrong PINs allowed per person before the time clock pauses them. */
const MAX_PIN_FAILURES = 5;
const PIN_LOCK_MS = 10 * 60_000;

type Row = Attendance & {
  staff: { fullName: string };
  device: { name: string } | null;
  editor: { username: string; staff: { fullName: string } | null } | null;
};
const rowInclude = {
  staff: { select: { fullName: true } },
  device: { select: { name: true } },
  editor: { select: { username: true, staff: { select: { fullName: true } } } },
} as const;

/** The shift a clock-in belongs to: the one starting nearest to it, within six hours. */
export function matchShift(clockIn: Date, shifts: Pick<Shift, 'startsAt' | 'endsAt'>[]) {
  let best: Pick<Shift, 'startsAt' | 'endsAt'> | null = null;
  for (const s of shifts) {
    const d = Math.abs(clockIn.getTime() - s.startsAt.getTime());
    if (d <= SHIFT_MATCH_MS && (!best || d < Math.abs(clockIn.getTime() - best.startsAt.getTime()))) best = s;
  }
  return best;
}

export const lateMinutes = (clockIn: Date, shiftStart: Date) => Math.max(0, Math.round((clockIn.getTime() - shiftStart.getTime()) / 60_000));

@Injectable()
export class AttendanceService {
  /** staffId → recent wrong-PIN timestamps (per API process; fine for one villa server). */
  private readonly pinFailures = new Map<string, number[]>();

  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly realtime: RealtimeService,
    private readonly settings: SettingsService,
  ) {}

  private tz = async () => (await this.settings.getAll()).timezone;

  // ───────────── time clock ─────────────

  /** Everyone on the terminal's list: active staff, who is on duty, and today's shift. */
  async board(): Promise<TimeClockStaffDto[]> {
    const tz = await this.tz();
    const today = localDate(tz);
    const dayStart = zonedInstant(today, '00:00', tz);
    const staff = await this.prisma.staff.findMany({
      where: { archivedAt: null },
      include: {
        attendance: { where: { clockOut: null }, take: 1 },
        shifts: { where: { startsAt: { gte: dayStart, lt: zonedInstant(addDays(today, 1), '00:00', tz) } }, orderBy: { startsAt: 'asc' }, take: 1 },
      },
      orderBy: { fullName: 'asc' },
    });
    return staff.map((s) => ({
      id: s.id,
      fullName: s.fullName,
      position: s.position,
      hasClockPin: !!s.clockPinHash,
      onDutySince: s.attendance[0]?.clockIn.toISOString() ?? null,
      todayShift: s.shifts[0] ? { start: localTime(tz, s.shifts[0].startsAt), end: localTime(tz, s.shifts[0].endsAt) } : null,
    }));
  }

  /** Clock in, or out if already in. The PIN proves who is at the terminal. */
  async clock(actor: AuthContext, body: ClockInput): Promise<ClockResultDto> {
    const staff = await this.prisma.staff.findUnique({ where: { id: body.staffId } });
    if (!staff || staff.archivedAt) throw new NotFoundException('Staff member not found');
    if (!staff.clockPinHash) throw new BadRequestException(`${staff.fullName} has no time-clock PIN yet. A manager sets it on the Staff page.`);
    this.checkLock(staff.id);
    if (!(await verifySecret(staff.clockPinHash, body.pin))) {
      this.fail(staff.id);
      // 403, not 401: a 401 would make the terminal think its own login expired.
      throw new ForbiddenException('Wrong PIN');
    }
    this.pinFailures.delete(staff.id);

    const tz = await this.tz();
    const now = new Date();
    const result = await this.prisma.$transaction(async (tx) => {
      // One clock action per person at a time (two taps, two terminals).
      await tx.$queryRaw`SELECT id FROM staff WHERE id = ${staff.id}::uuid FOR UPDATE`;
      const open = await tx.attendance.findFirst({ where: { staffId: staff.id, clockOut: null } });
      if (open) {
        const hours = hoursBetween(open.clockIn, now);
        if (hours > MISSING_CLOCK_OUT_HOURS) {
          throw new ConflictException(
            `${staff.fullName} was clocked in at ${formatDate(localDate(tz, open.clockIn))} ${localTime(tz, open.clockIn)} and never clocked out. ` +
              'A manager needs to fix that record on the Attendance page first.',
          );
        }
        await tx.attendance.update({ where: { id: open.id }, data: { clockOut: now } });
        await this.audit.record({ actor, action: 'attendance.clock_out', entity: 'attendance', entityId: open.id, after: { staffId: staff.id, clockOut: now, hours } }, tx);
        return { action: 'out' as const, id: open.id, hours };
      }
      const id = randomUUID();
      await tx.attendance.create({ data: { id, staffId: staff.id, clockIn: now, deviceId: actor.deviceId, source: 'clock' } });
      await this.audit.record({ actor, action: 'attendance.clock_in', entity: 'attendance', entityId: id, after: { staffId: staff.id, clockIn: now } }, tx);
      return { action: 'in' as const, id, hours: null };
    });

    const dto: ClockResultDto = { action: result.action, staffId: staff.id, staffName: staff.fullName, at: now.toISOString(), hours: result.hours };
    this.realtime.emit({ roles: STAFF_AUDIENCE }, EVENTS.attendanceClocked, dto, result.id);
    return dto;
  }

  private checkLock(staffId: string) {
    const recent = (this.pinFailures.get(staffId) ?? []).filter((t) => Date.now() - t < PIN_LOCK_MS);
    this.pinFailures.set(staffId, recent);
    if (recent.length >= MAX_PIN_FAILURES) {
      throw new HttpException(
        { message: 'Too many wrong PINs. Try again in a few minutes, or ask a manager to reset the PIN.' },
        HttpStatus.TOO_MANY_REQUESTS,
      );
    }
  }

  private fail(staffId: string) {
    this.pinFailures.set(staffId, [...(this.pinFailures.get(staffId) ?? []), Date.now()]);
  }

  // ───────────── records ─────────────

  async list(actor: AuthContext, q: AttendanceListQuery): Promise<AttendanceDto[]> {
    const scope = ownScope(actor);
    if (!scope) return [];
    if (q.to < q.from) throw new BadRequestException('"to" is before "from"');
    if (nightsBetween(q.from, q.to) > 62) throw new BadRequestException('Ask for at most two months at a time');
    const tz = await this.tz();
    const from = zonedInstant(q.from, '00:00', tz);
    const to = zonedInstant(addDays(q.to, 1), '00:00', tz);
    const where = { ...(q.staffId ? { staffId: q.staffId } : {}), ...scope };
    const [rows, shifts] = await Promise.all([
      this.prisma.attendance.findMany({ where: { ...where, clockIn: { gte: from, lt: to } }, include: rowInclude, orderBy: [{ clockIn: 'desc' }] }),
      this.prisma.shift.findMany({
        where: { ...where, startsAt: { gte: new Date(from.getTime() - SHIFT_MATCH_MS), lt: new Date(to.getTime() + SHIFT_MATCH_MS) } },
      }),
    ]);
    const byStaff = new Map<string, Shift[]>();
    for (const s of shifts) byStaff.set(s.staffId, [...(byStaff.get(s.staffId) ?? []), s]);
    return rows.map((r) => this.toDto(r, tz, byStaff.get(r.staffId) ?? []));
  }

  async create(actor: AuthContext, body: CreateAttendanceInput): Promise<AttendanceDto> {
    const tz = await this.tz();
    const clockIn = new Date(body.clockIn);
    const clockOut = body.clockOut ? new Date(body.clockOut) : null;
    if (clockIn.getTime() > Date.now() + 60_000) throw new BadRequestException('Clock-in is in the future');
    const row = await this.prisma.$transaction(async (tx) => {
      const staff = await tx.staff.findUnique({ where: { id: body.staffId } });
      if (!staff) throw new NotFoundException('Staff member not found');
      if (!clockOut) await this.noOtherOpen(tx, body.staffId, null, staff.fullName);
      const id = body.id ?? randomUUID();
      const r = await tx.attendance.create({
        data: { id, staffId: body.staffId, clockIn, clockOut, source: 'manual', note: body.note, editedBy: actor.userId, deviceId: actor.deviceId },
        include: rowInclude,
      });
      await this.audit.record({ actor, action: 'attendance.create', entity: 'attendance', entityId: id, after: r }, tx);
      return r;
    });
    return this.changed(row, tz);
  }

  async update(actor: AuthContext, id: string, body: UpdateAttendanceInput): Promise<AttendanceDto> {
    const tz = await this.tz();
    const row = await this.prisma.$transaction(async (tx) => {
      const before = await tx.attendance.findUniqueOrThrow({ where: { id } });
      const clockIn = body.clockIn ? new Date(body.clockIn) : before.clockIn;
      const clockOut = body.clockOut === undefined ? before.clockOut : body.clockOut === null ? null : new Date(body.clockOut);
      if (clockOut && clockOut <= clockIn) throw new BadRequestException('Clock-out must be after clock-in');
      if (clockIn.getTime() > Date.now() + 60_000) throw new BadRequestException('Clock-in is in the future');
      if (!clockOut && before.clockOut) {
        const staff = await tx.staff.findUniqueOrThrow({ where: { id: before.staffId } });
        await this.noOtherOpen(tx, before.staffId, id, staff.fullName);
      }
      const r = await tx.attendance.update({
        where: { id },
        data: { clockIn, clockOut, note: body.note, editedBy: actor.userId, editedAt: new Date() },
        include: rowInclude,
      });
      await this.audit.record({ actor, action: 'attendance.update', entity: 'attendance', entityId: id, before, after: r }, tx);
      return r;
    });
    return this.changed(row, tz);
  }

  async remove(actor: AuthContext, id: string, body: DeleteAttendanceInput) {
    await this.prisma.$transaction(async (tx) => {
      const before = await tx.attendance.findUniqueOrThrow({ where: { id } });
      await tx.attendance.delete({ where: { id } });
      await this.audit.record({ actor, action: 'attendance.delete', entity: 'attendance', entityId: id, before, after: { reason: body.reason } }, tx);
    });
    this.realtime.emit({ roles: STAFF_AUDIENCE }, EVENTS.attendanceChanged, { id, deleted: true }, id);
  }

  private async noOtherOpen(tx: Tx, staffId: string, exceptId: string | null, name: string) {
    const open = await tx.attendance.findFirst({ where: { staffId, clockOut: null, ...(exceptId ? { id: { not: exceptId } } : {}) } });
    if (open) throw new ConflictException(`${name} is already clocked in. Close that record first.`);
  }

  private async changed(row: Row, tz: string) {
    const shifts = await this.prisma.shift.findMany({
      where: { staffId: row.staffId, startsAt: { gte: new Date(row.clockIn.getTime() - SHIFT_MATCH_MS), lte: new Date(row.clockIn.getTime() + SHIFT_MATCH_MS) } },
    });
    const dto = this.toDto(row, tz, shifts);
    this.realtime.emit({ roles: MANAGER_AUDIENCE }, EVENTS.attendanceChanged, dto, dto.id);
    return dto;
  }

  toDto(r: Row, tz: string, shifts: Shift[]): AttendanceDto {
    const shift = matchShift(r.clockIn, shifts);
    const end = r.clockOut ?? new Date();
    return {
      id: r.id,
      staffId: r.staffId,
      staffName: r.staff.fullName,
      date: localDate(tz, r.clockIn),
      clockIn: r.clockIn.toISOString(),
      clockOut: r.clockOut?.toISOString() ?? null,
      hours: Math.max(0, hoursBetween(r.clockIn, end)),
      source: r.source === 'manual' ? 'manual' : 'clock',
      edited: !!r.editedAt,
      editedByName: r.editor ? (r.editor.staff?.fullName ?? r.editor.username) : null,
      note: r.note,
      deviceName: r.device?.name ?? null,
      shift: shift ? { start: localTime(tz, shift.startsAt), end: localTime(tz, shift.endsAt) } : null,
      lateMinutes: shift ? lateMinutes(r.clockIn, shift.startsAt) : null,
      missingClockOut: !r.clockOut && hoursBetween(r.clockIn, new Date()) > MISSING_CLOCK_OUT_HOURS,
    };
  }
}
