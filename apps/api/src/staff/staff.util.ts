import { ForbiddenException } from '@nestjs/common';
import type { Prisma, Staff } from '@prisma/client';
import { localDate, localTime, type StaffDto, type UserRole } from '@tev/shared';
import type { AuthContext } from '../common/auth-context';

export type Tx = Prisma.TransactionClient;

/** Everyone sees the time clock; managers see everything else (spec §2: others see their own). */
export const STAFF_AUDIENCE: UserRole[] = ['owner', 'manager', 'reception', 'waiter', 'kitchen', 'inventory'];
export const MANAGER_AUDIENCE: UserRole[] = ['owner', 'manager'];

export const isManager = (a: AuthContext) => a.role === 'owner' || a.role === 'manager';
export function requireManager(a: AuthContext, what: string) {
  if (!isManager(a)) throw new ForbiddenException(`Only an owner or manager can ${what}`);
}

/**
 * Which staff records a caller may see: managers all, everyone else only the person their
 * login is linked to (a login without a staff link sees nobody).
 */
export function ownScope(a: AuthContext): { staffId?: string } | null {
  if (isManager(a)) return {};
  return a.staffId ? { staffId: a.staffId } : null;
}

export const round2 = (n: number) => Math.round(n * 100) / 100;

export const staffInclude = { users: { select: { username: true } } } satisfies Prisma.StaffInclude;
export type StaffRow = Staff & { users: { username: string }[] };

export const toStaffDto = (s: StaffRow): StaffDto => ({
  id: s.id,
  fullName: s.fullName,
  phone: s.phone,
  nic: s.nic,
  position: s.position,
  hourlyRate: s.hourlyRate?.toString() ?? null,
  monthlySalary: s.monthlySalary?.toString() ?? null,
  joinedOn: s.joinedOn?.toISOString().slice(0, 10) ?? null,
  archivedAt: s.archivedAt?.toISOString() ?? null,
  hasClockPin: !!s.clockPinHash,
  usernames: s.users.map((u) => u.username).sort(),
});

/** Local date + HH:mm of an instant, for display and grouping. */
export const localParts = (tz: string, at: Date) => ({ date: localDate(tz, at), time: localTime(tz, at) });
