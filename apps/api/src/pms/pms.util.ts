import { ForbiddenException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import type { Guest, Payment, FolioCharge, RatePlan, Room, RoomType } from '@prisma/client';
import {
  nightsBetween,
  type FolioChargeDto,
  type GuestDto,
  type MealPlan,
  type PaymentDto,
  type PaymentMethodName,
  type RatePlanDto,
  type ReservationRoomDto,
  type ReservationSource,
  type ReservationSummaryDto,
  type RoomDto,
  type RoomStatus,
  type UserRole,
} from '@tev/shared';
import type { AuthContext } from '../common/auth-context';

export type Tx = Prisma.TransactionClient;
export const D = Prisma.Decimal;
export type Dec = Prisma.Decimal;

/** 'YYYY-MM-DD' → Date at UTC midnight (how Prisma reads/writes @db.Date). */
export const toDate = (iso: string) => new Date(`${iso}T00:00:00Z`);
/** Date (from a @db.Date column) → 'YYYY-MM-DD'. */
export const fromDate = (d: Date) => d.toISOString().slice(0, 10);
export const optDate = (d: Date | null | undefined) => (d ? fromDate(d) : null);
export const iso = (d: Date | null | undefined) => (d ? d.toISOString() : null);
export const money = (d: Dec) => d.toFixed(2);
export const round2 = (d: Dec) => d.toDecimalPlaces(2, Prisma.Decimal.ROUND_HALF_UP);

const MANAGERS: UserRole[] = ['owner', 'manager'];
export const isManager = (actor: AuthContext) => MANAGERS.includes(actor.role);
export function requireManager(actor: AuthContext, what: string) {
  if (!isManager(actor)) throw new ForbiddenException(`Only an owner or manager can ${what}`);
}

export function toRoomTypeDto(t: RoomType & { _count?: { rooms: number } }) {
  return {
    id: t.id,
    name: t.name,
    maxAdults: t.maxAdults,
    maxChildren: t.maxChildren,
    baseRate: money(t.baseRate),
    description: t.description,
    archivedAt: iso(t.archivedAt),
    roomCount: t._count?.rooms ?? 0,
  };
}

export function toRoomDto(r: Room & { roomType: { name: string } }): RoomDto {
  return {
    id: r.id,
    roomTypeId: r.roomTypeId,
    roomTypeName: r.roomType.name,
    number: r.number,
    floorOrBlock: r.floorOrBlock,
    housekeepingStatus: r.housekeepingStatus as RoomStatus,
    notes: r.notes,
    archivedAt: iso(r.archivedAt),
  };
}

export function toRatePlanDto(p: RatePlan): RatePlanDto {
  return {
    id: p.id,
    roomTypeId: p.roomTypeId,
    name: p.name,
    mealPlan: p.mealPlan as MealPlan,
    validFrom: fromDate(p.validFrom),
    validTo: fromDate(p.validTo),
    nightlyRate: money(p.nightlyRate),
    extraAdultRate: money(p.extraAdultRate),
    extraChildRate: money(p.extraChildRate),
  };
}

export function toGuestDto(g: Guest, stayCount?: number): GuestDto {
  return {
    id: g.id,
    fullName: g.fullName,
    phone: g.phone,
    email: g.email,
    country: g.country,
    passportOrNic: g.passportOrNic,
    dateOfBirth: optDate(g.dateOfBirth),
    notes: g.notes,
    createdAt: g.createdAt.toISOString(),
    ...(stayCount !== undefined ? { stayCount } : {}),
  };
}

export function toChargeDto(c: FolioCharge): FolioChargeDto {
  return {
    id: c.id,
    kind: c.kind,
    description: c.description,
    quantity: c.quantity.toString(),
    unitPrice: money(c.unitPrice),
    amount: money(c.amount),
    serviceDate: fromDate(c.serviceDate),
    voidedAt: iso(c.voidedAt),
    voidReason: c.voidReason,
    createdBy: c.createdBy,
    createdAt: c.createdAt.toISOString(),
  };
}

export const paymentLkr = (p: Pick<Payment, 'amount' | 'fxRate'>) => round2(p.amount.mul(p.fxRate ?? 1));

export function toPaymentDto(p: Payment): PaymentDto {
  return {
    id: p.id,
    method: p.method as PaymentMethodName,
    amount: money(p.amount),
    currency: p.currency,
    fxRate: p.fxRate ? p.fxRate.toString() : null,
    amountLkr: money(paymentLkr(p)),
    reference: p.reference,
    receivedBy: p.receivedBy,
    receivedAt: p.receivedAt.toISOString(),
  };
}

/** Prisma include for everything a reservation summary needs. */
export const reservationInclude = {
  primaryGuest: true,
  rooms: { include: { room: true, roomType: true, ratePlan: true }, orderBy: { createdAt: 'asc' } },
} satisfies Prisma.ReservationInclude;

export type ReservationWithRooms = Prisma.ReservationGetPayload<{ include: typeof reservationInclude }>;

export function toReservationRoomDto(rr: ReservationWithRooms['rooms'][number]): ReservationRoomDto {
  return {
    id: rr.id,
    roomTypeId: rr.roomTypeId,
    roomTypeName: rr.roomType.name,
    roomId: rr.roomId,
    roomNumber: rr.room?.number ?? null,
    roomStatus: (rr.room?.housekeepingStatus as RoomStatus | undefined) ?? null,
    ratePlanId: rr.ratePlanId,
    ratePlanName: rr.ratePlan?.name ?? null,
    mealPlan: (rr.ratePlan?.mealPlan as MealPlan | undefined) ?? null,
    nightlyRate: money(rr.nightlyRate),
    startDate: fromDate(rr.startDate),
    endDate: fromDate(rr.endDate),
  };
}

export function toReservationSummary(r: ReservationWithRooms): ReservationSummaryDto {
  const arrival = fromDate(r.arrival);
  const departure = fromDate(r.departure);
  return {
    id: r.id,
    code: r.code,
    status: r.status,
    source: r.source as ReservationSource,
    externalRef: r.externalRef,
    arrival,
    departure,
    nights: nightsBetween(arrival, departure),
    adults: r.adults,
    children: r.children,
    guest: { id: r.primaryGuest.id, fullName: r.primaryGuest.fullName, phone: r.primaryGuest.phone },
    rooms: r.rooms.map(toReservationRoomDto),
    createdAt: r.createdAt.toISOString(),
  };
}
