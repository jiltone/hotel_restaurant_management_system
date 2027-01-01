import { Controller, Get, Query } from '@nestjs/common';
import { Prisma, type Shift } from '@prisma/client';
import {
  hoursBetween,
  localDate,
  monthRange,
  payrollQuerySchema,
  zonedInstant,
  type PayrollQuery,
  type PayrollRowDto,
  type PayrollSummaryDto,
} from '@tev/shared';
import type { AuthContext } from '../common/auth-context';
import { Can, CurrentAuth } from '../common/decorators';
import { PrismaService } from '../common/prisma.service';
import { ZodPipe } from '../common/zod.pipe';
import { SettingsService } from '../settings/settings.service';
import { LATE_GRACE_MIN, lateMinutes, matchShift } from './attendance.service';
import { requireManager, round2 } from './staff.util';

const D = Prisma.Decimal;

/**
 * Payroll summary — the inputs for paying people, not payslips (spec §4: "inputs only").
 * Hours come from closed attendance records; a day's hours beyond the overtime threshold
 * (Settings) are overtime. The month's service charge is shared by days worked.
 */
@Controller('payroll')
export class PayrollController {
  constructor(
    private readonly prisma: PrismaService,
    private readonly settings: SettingsService,
  ) {}

  @Get('summary')
  @Can('staff', 'write')
  async summary(@CurrentAuth() actor: AuthContext, @Query(new ZodPipe(payrollQuerySchema)) q: PayrollQuery): Promise<PayrollSummaryDto> {
    requireManager(actor, 'see the payroll summary');
    const s = await this.settings.getAll();
    const tz = s.timezone;
    const otAfter = s.overtime_daily_hours;
    const { from, to } = monthRange(q.month);
    const start = zonedInstant(from, '00:00', tz);
    const end = zonedInstant(to, '00:00', tz);

    const [records, shifts, staff, roomSc, restaurantSc] = await Promise.all([
      this.prisma.attendance.findMany({ where: { clockIn: { gte: start, lt: end } }, orderBy: { clockIn: 'asc' } }),
      this.prisma.shift.findMany({ where: { startsAt: { gte: new Date(start.getTime() - 6 * 3_600_000), lt: new Date(end.getTime() + 6 * 3_600_000) } } }),
      this.prisma.staff.findMany({ orderBy: { fullName: 'asc' } }),
      this.prisma.folioCharge.aggregate({
        _sum: { amount: true },
        where: { kind: 'service_charge', voidedAt: null, serviceDate: { gte: new Date(`${from}T00:00:00Z`), lt: new Date(`${to}T00:00:00Z`) } },
      }),
      this.prisma.bill.aggregate({
        _sum: { serviceCharge: true },
        where: { status: { in: ['paid', 'posted_to_room'] }, closedAt: { gte: start, lt: end } },
      }),
    ]);

    const shiftsBy = new Map<string, Shift[]>();
    for (const sh of shifts) shiftsBy.set(sh.staffId, [...(shiftsBy.get(sh.staffId) ?? []), sh]);

    type Acc = { days: Map<string, number>; open: number; late: number };
    const acc = new Map<string, Acc>();
    for (const r of records) {
      const a = acc.get(r.staffId) ?? { days: new Map(), open: 0, late: 0 };
      acc.set(r.staffId, a);
      const shift = matchShift(r.clockIn, shiftsBy.get(r.staffId) ?? []);
      if (shift && lateMinutes(r.clockIn, shift.startsAt) > LATE_GRACE_MIN) a.late++;
      if (!r.clockOut) {
        a.open++;
        continue;
      }
      const day = localDate(tz, r.clockIn);
      a.days.set(day, (a.days.get(day) ?? 0) + hoursBetween(r.clockIn, r.clockOut));
    }

    const pool = new D(roomSc._sum.amount ?? 0).add(restaurantSc._sum.serviceCharge ?? 0);
    const included = staff.filter((p) => !p.archivedAt || acc.has(p.id));
    const totalDays = included.reduce((n, p) => n + (acc.get(p.id)?.days.size ?? 0), 0);

    let shared = new D(0);
    const rows: PayrollRowDto[] = included.map((p) => {
      const a = acc.get(p.id);
      const dayHours = [...(a?.days.values() ?? [])];
      const hoursWorked = round2(dayHours.reduce((n, h) => n + h, 0));
      const overtimeHours = round2(dayHours.reduce((n, h) => n + Math.max(0, h - otAfter), 0));
      const scheduledHours = round2(
        (shiftsBy.get(p.id) ?? []).filter((sh) => sh.startsAt >= start && sh.startsAt < end).reduce((n, sh) => n + hoursBetween(sh.startsAt, sh.endsAt), 0),
      );
      const daysWorked = a?.days.size ?? 0;
      const share = totalDays ? pool.mul(daysWorked).div(totalDays).toDecimalPlaces(2, Prisma.Decimal.ROUND_DOWN) : new D(0);
      shared = shared.add(share);
      return {
        staffId: p.id,
        fullName: p.fullName,
        position: p.position,
        payBasis: p.monthlySalary ? 'monthly' : p.hourlyRate ? 'hourly' : 'none',
        monthlySalary: p.monthlySalary?.toFixed(2) ?? null,
        hourlyRate: p.hourlyRate?.toFixed(2) ?? null,
        daysWorked,
        hoursWorked,
        regularHours: round2(hoursWorked - overtimeHours),
        overtimeHours,
        scheduledHours,
        lateCount: a?.late ?? 0,
        openRecords: a?.open ?? 0,
        serviceChargeShare: share.toFixed(2),
      };
    });

    // Rounding cents go to the person with the most days, so the shares add up to the pool.
    const leftover = pool.sub(shared);
    if (totalDays && !leftover.isZero()) {
      const top = rows.reduce((b, r) => (r.daysWorked > b.daysWorked ? r : b), rows[0]);
      top.serviceChargeShare = new D(top.serviceChargeShare).add(leftover).toFixed(2);
    }

    return {
      month: q.month,
      from,
      to,
      overtimeDailyHours: otAfter,
      serviceChargePool: pool.toFixed(2),
      serviceChargeRooms: new D(roomSc._sum.amount ?? 0).toFixed(2),
      serviceChargeRestaurant: new D(restaurantSc._sum.serviceCharge ?? 0).toFixed(2),
      totalDaysWorked: totalDays,
      rows,
    };
  }
}
