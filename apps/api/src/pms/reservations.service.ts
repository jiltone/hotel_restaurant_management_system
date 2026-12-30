import { BadRequestException, ConflictException, ForbiddenException, Injectable } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import type { Prisma, ReservationStatus } from '@prisma/client';
import {
  ACTIVE_RESERVATION_STATUSES,
  addDays,
  eachNight,
  EVENTS,
  localDate,
  type AssignRoomInput,
  type AvailabilityDto,
  type CalendarDto,
  type CheckOutInput,
  type CheckOutPreviewDto,
  type CreateReservationInput,
  type FrontDeskDto,
  type ReservationDto,
  type ReservationListQuery,
  type ReservationSummaryDto,
  type RoomStatus,
  type UpdateReservationInput,
} from '@tev/shared';
import { AuditService } from '../audit/audit.service';
import type { AuthContext } from '../common/auth-context';
import { PrismaService } from '../common/prisma.service';
import { RealtimeService } from '../realtime/realtime.service';
import { SettingsService } from '../settings/settings.service';
import { FoliosService } from './folios.service';
import { createGuest } from './guests.controller';
import {
  D,
  fromDate,
  iso,
  isManager,
  money,
  reservationInclude,
  toDate,
  toGuestDto,
  toReservationSummary,
  toRoomDto,
  type Tx,
} from './pms.util';

/** Serialises everything that hands out inventory or numbers (bookings, codes, invoices). */
const BOOKING_LOCK = 724_001;
const FINAL: ReservationStatus[] = ['checked_out', 'cancelled', 'no_show'];
const FRONT_OFFICE = ['owner', 'manager', 'reception'] as const;

const detailInclude = {
  ...reservationInclude,
  folio: true,
} satisfies Prisma.ReservationInclude;

@Injectable()
export class ReservationsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly realtime: RealtimeService,
    private readonly settings: SettingsService,
    private readonly folios: FoliosService,
  ) {}

  async businessDate(tx: Tx | PrismaService = this.prisma) {
    const s = await this.settings.getAll(tx);
    return localDate(s.timezone);
  }

  private lock(tx: Tx) {
    return tx.$queryRaw`SELECT 1 FROM pg_advisory_xact_lock(${BOOKING_LOCK}::bigint)`;
  }

  private async nextNumber(tx: Tx, prefix: string, kind: 'reservation' | 'invoice') {
    const last =
      kind === 'reservation'
        ? (await tx.reservation.findFirst({ where: { code: { startsWith: prefix } }, orderBy: { code: 'desc' }, select: { code: true } }))?.code
        : (await tx.folio.findFirst({ where: { invoiceNumber: { startsWith: prefix } }, orderBy: { invoiceNumber: 'desc' }, select: { invoiceNumber: true } }))
            ?.invoiceNumber;
    const n = last ? Number(last.slice(prefix.length)) + 1 : 1;
    return `${prefix}${String(n).padStart(4, '0')}`;
  }

  // ── Availability ──────────────────────────────────────────────────────────

  async availability(tx: Tx | PrismaService, from: string, to: string, excludeReservationId?: string): Promise<AvailabilityDto> {
    const [types, rooms, booked, plans] = await Promise.all([
      tx.roomType.findMany({ where: { archivedAt: null }, orderBy: { name: 'asc' } }),
      tx.room.findMany({ where: { archivedAt: null, housekeepingStatus: { not: 'out_of_order' } } }),
      tx.reservationRoom.findMany({
        where: {
          startDate: { lt: toDate(to) },
          endDate: { gt: toDate(from) },
          reservation: {
            status: { in: ACTIVE_RESERVATION_STATUSES },
            ...(excludeReservationId ? { id: { not: excludeReservationId } } : {}),
          },
        },
        select: { roomTypeId: true, roomId: true, startDate: true, endDate: true },
      }),
      tx.ratePlan.findMany({ where: { validFrom: { lte: toDate(from) }, validTo: { gte: toDate(from) } }, orderBy: { name: 'asc' } }),
    ]);
    const nights = eachNight(from, to);
    const takenRooms = new Set(booked.filter((b) => b.roomId).map((b) => b.roomId!));
    return {
      from,
      to,
      nights: nights.length,
      roomTypes: types.map((t) => {
        const typeRooms = rooms.filter((r) => r.roomTypeId === t.id);
        const typeBookings = booked.filter((b) => b.roomTypeId === t.id);
        // Peak number of this type's rooms needed on any single night of the range.
        let peak = 0;
        for (const night of nights) {
          const d = toDate(night).getTime();
          const n = typeBookings.filter((b) => b.startDate.getTime() <= d && b.endDate.getTime() > d).length;
          if (n > peak) peak = n;
        }
        return {
          roomTypeId: t.id,
          name: t.name,
          maxAdults: t.maxAdults,
          maxChildren: t.maxChildren,
          totalRooms: typeRooms.length,
          available: Math.max(0, typeRooms.length - peak),
          freeRooms: typeRooms
            .filter((r) => !takenRooms.has(r.id))
            .sort((a, b) => a.number.localeCompare(b.number, undefined, { numeric: true }))
            .map((r) => ({ id: r.id, number: r.number, housekeepingStatus: r.housekeepingStatus as RoomStatus })),
          rates: [
            { ratePlanId: null, name: 'Base rate', mealPlan: null, nightlyRate: money(t.baseRate) },
            ...plans
              .filter((p) => p.roomTypeId === t.id)
              .map((p) => ({ ratePlanId: p.id, name: p.name, mealPlan: p.mealPlan as 'RO' | 'BB' | 'HB' | 'FB', nightlyRate: money(p.nightlyRate) })),
          ],
        };
      }),
    };
  }

  /** Throws 409 unless every requested room type (and specific room) is free for the range. */
  private async assertBookable(
    tx: Tx,
    from: string,
    to: string,
    rooms: { roomTypeId: string; roomId?: string | null }[],
    excludeReservationId?: string,
  ) {
    const avail = await this.availability(tx, from, to, excludeReservationId);
    const want = new Map<string, number>();
    for (const r of rooms) want.set(r.roomTypeId, (want.get(r.roomTypeId) ?? 0) + 1);
    for (const [typeId, count] of want) {
      const t = avail.roomTypes.find((x) => x.roomTypeId === typeId);
      if (!t) throw new BadRequestException('Unknown or archived room type');
      if (t.available < count) {
        throw new ConflictException({
          message: `Only ${t.available} ${t.name} room(s) free for those dates`,
          details: { roomTypeId: typeId, available: t.available, requested: count },
        });
      }
    }
    for (const r of rooms) {
      if (!r.roomId) continue;
      const t = avail.roomTypes.find((x) => x.roomTypeId === r.roomTypeId)!;
      if (!t.freeRooms.some((f) => f.id === r.roomId)) {
        throw new ConflictException('That room is not free for those dates (or is not of the chosen type)');
      }
    }
    return avail;
  }

  // ── Reads ────────────────────────────────────────────────────────────────

  async get(id: string, tx: Tx | PrismaService = this.prisma): Promise<ReservationDto> {
    const r = await tx.reservation.findUniqueOrThrow({ where: { id }, include: detailInclude });
    const folio = r.folio ? { ...r.folio, totals: await this.folios.balance(tx, r.folio.id) } : null;
    return {
      ...toReservationSummary(r),
      specialRequests: r.specialRequests,
      cancelReason: r.cancelReason,
      checkedInAt: iso(r.checkedInAt),
      checkedOutAt: iso(r.checkedOutAt),
      guest: toGuestDto(r.primaryGuest),
      folio: folio
        ? { id: folio.id, status: folio.status, balance: money(folio.totals.balance), invoiceNumber: folio.invoiceNumber }
        : null,
    };
  }

  async list(q: ReservationListQuery): Promise<ReservationSummaryDto[]> {
    const where: Prisma.ReservationWhereInput = {};
    if (q.status) where.status = q.status;
    if (q.from) where.departure = { gt: toDate(q.from) };
    if (q.to) where.arrival = { lt: toDate(q.to) };
    if (q.q) {
      const term = q.q;
      where.OR = [
        { code: { contains: term, mode: 'insensitive' } },
        { externalRef: { contains: term, mode: 'insensitive' } },
        { primaryGuest: { fullName: { contains: term, mode: 'insensitive' } } },
        { primaryGuest: { phone: { contains: term } } },
      ];
    }
    const rows = await this.prisma.reservation.findMany({
      where,
      include: reservationInclude,
      orderBy: [{ arrival: q.from || q.to ? 'asc' : 'desc' }, { code: 'asc' }],
      take: q.limit,
    });
    return rows.map(toReservationSummary);
  }

  async calendar(from: string, to: string): Promise<CalendarDto> {
    const [rooms, rrs] = await Promise.all([
      this.prisma.room.findMany({ where: { archivedAt: null }, include: { roomType: true } }),
      this.prisma.reservationRoom.findMany({
        where: {
          startDate: { lt: toDate(to) },
          endDate: { gt: toDate(from) },
          reservation: { status: { in: [...ACTIVE_RESERVATION_STATUSES, 'checked_out'] } },
        },
        include: { reservation: { include: { primaryGuest: true } } },
        orderBy: { startDate: 'asc' },
      }),
    ]);
    return {
      from,
      to,
      rooms: rooms.map(toRoomDto).sort((a, b) => a.number.localeCompare(b.number, undefined, { numeric: true })),
      bookings: rrs.map((rr) => ({
        reservationRoomId: rr.id,
        reservationId: rr.reservationId,
        code: rr.reservation.code,
        guestName: rr.reservation.primaryGuest.fullName,
        status: rr.reservation.status,
        roomId: rr.roomId,
        roomTypeId: rr.roomTypeId,
        startDate: fromDate(rr.startDate),
        endDate: fromDate(rr.endDate),
      })),
    };
  }

  async frontDesk(date?: string): Promise<FrontDeskDto> {
    const day = date ?? (await this.businessDate());
    const d = toDate(day);
    const [arrivals, departures, inHouse, rooms] = await Promise.all([
      this.prisma.reservation.findMany({
        where: { arrival: d, status: { in: ['tentative', 'confirmed'] } },
        include: reservationInclude,
        orderBy: { code: 'asc' },
      }),
      this.prisma.reservation.findMany({
        where: { status: 'checked_in', departure: { lte: d } },
        include: reservationInclude,
        orderBy: { code: 'asc' },
      }),
      this.prisma.reservation.findMany({ where: { status: 'checked_in' }, include: reservationInclude, orderBy: { code: 'asc' } }),
      this.prisma.room.findMany({ where: { archivedAt: null }, include: { roomType: true } }),
    ]);
    const occupied = new Map<string, { reservationId: string; code: string; guestName: string }>();
    for (const r of inHouse)
      for (const rr of r.rooms) if (rr.roomId) occupied.set(rr.roomId, { reservationId: r.id, code: r.code, guestName: r.primaryGuest.fullName });
    const roomDtos = rooms
      .map((r) => ({ ...toRoomDto(r), occupiedBy: occupied.get(r.id) ?? null }))
      .sort((a, b) => a.number.localeCompare(b.number, undefined, { numeric: true }));
    return {
      date: day,
      arrivals: arrivals.map(toReservationSummary),
      departures: departures.map(toReservationSummary),
      inHouse: inHouse.map(toReservationSummary),
      rooms: roomDtos,
      counts: {
        rooms: roomDtos.length,
        occupied: occupied.size,
        arrivals: arrivals.length,
        departures: departures.length,
        dirty: roomDtos.filter((r) => r.housekeepingStatus === 'dirty').length,
        outOfOrder: roomDtos.filter((r) => r.housekeepingStatus === 'out_of_order').length,
      },
    };
  }

  // ── Writes ───────────────────────────────────────────────────────────────

  private emit(type: (typeof EVENTS)[keyof typeof EVENTS], dto: ReservationDto) {
    this.realtime.emit({ roles: [...FRONT_OFFICE] }, type, dto, dto.id);
  }

  async create(actor: AuthContext, body: CreateReservationInput): Promise<ReservationDto> {
    const dto = await this.prisma.$transaction(async (tx) => {
      await this.lock(tx);
      const avail = await this.assertBookable(tx, body.arrival, body.departure, body.rooms);
      const guestId = body.guestId ?? (await createGuest(tx, body.guest!)).id;
      if (body.guestId) await tx.guest.findUniqueOrThrow({ where: { id: body.guestId } });

      const plans = await tx.ratePlan.findMany({ where: { id: { in: body.rooms.flatMap((r) => (r.ratePlanId ? [r.ratePlanId] : [])) } } });
      const roomRows = body.rooms.map((r) => {
        const type = avail.roomTypes.find((t) => t.roomTypeId === r.roomTypeId)!;
        const plan = r.ratePlanId ? plans.find((p) => p.id === r.ratePlanId) : undefined;
        if (r.ratePlanId && (!plan || plan.roomTypeId !== r.roomTypeId)) throw new BadRequestException('Rate plan does not belong to that room type');
        const quoted = type.rates.find((q) => q.ratePlanId === (r.ratePlanId ?? null))?.nightlyRate;
        if (quoted === undefined) throw new BadRequestException(`Rate plan "${plan?.name}" is not valid for the arrival date`);
        return {
          id: r.id ?? randomUUID(),
          roomTypeId: r.roomTypeId,
          ratePlanId: r.ratePlanId ?? null,
          roomId: r.roomId ?? null,
          nightlyRate: new D(r.nightlyRate ?? quoted),
          startDate: toDate(body.arrival),
          endDate: toDate(body.departure),
        };
      });

      const code = await this.nextNumber(tx, `TEV-${body.arrival.slice(2, 4)}-`, 'reservation');
      const reservation = await tx.reservation.create({
        data: {
          id: body.id ?? randomUUID(),
          code,
          primaryGuestId: guestId,
          source: body.source,
          externalRef: body.externalRef ?? null,
          status: body.status,
          arrival: toDate(body.arrival),
          departure: toDate(body.departure),
          adults: body.adults,
          children: body.children,
          specialRequests: body.specialRequests ?? null,
          createdBy: actor.userId,
          rooms: { create: roomRows },
          folio: { create: { id: randomUUID() } },
        },
      });
      const created = await this.get(reservation.id, tx);
      await this.audit.record({ actor, action: 'reservation.create', entity: 'reservations', entityId: reservation.id, after: created }, tx);
      return created;
    });
    this.emit(EVENTS.reservationCreated, dto);
    return dto;
  }

  async update(actor: AuthContext, id: string, body: UpdateReservationInput): Promise<ReservationDto> {
    const dto = await this.prisma.$transaction(async (tx) => {
      await this.lock(tx);
      const before = await tx.reservation.findUniqueOrThrow({ where: { id }, include: { rooms: true } });
      if (FINAL.includes(before.status)) throw new ConflictException(`A ${before.status.replace('_', ' ')} reservation cannot be changed`);
      const arrival = body.arrival ?? fromDate(before.arrival);
      const departure = body.departure ?? fromDate(before.departure);
      if (departure <= arrival) throw new BadRequestException('Departure must be after arrival');
      const datesChanged = arrival !== fromDate(before.arrival) || departure !== fromDate(before.departure);
      if (before.status === 'checked_in' && arrival !== fromDate(before.arrival)) {
        throw new ConflictException('The guest is already checked in; only the departure date can change');
      }
      if (before.status === 'checked_in' && departure < (await this.businessDate(tx))) {
        throw new BadRequestException('Departure cannot be in the past for an in-house guest');
      }
      if (datesChanged) {
        await this.assertBookable(tx, arrival, departure, before.rooms, id);
        await tx.reservationRoom.updateMany({ where: { reservationId: id }, data: { startDate: toDate(arrival), endDate: toDate(departure) } });
      }
      if (body.primaryGuestId) await tx.guest.findUniqueOrThrow({ where: { id: body.primaryGuestId } });
      await tx.reservation.update({
        where: { id },
        data: {
          source: body.source,
          externalRef: body.externalRef,
          status: body.status && before.status !== 'checked_in' ? body.status : undefined,
          arrival: toDate(arrival),
          departure: toDate(departure),
          adults: body.adults,
          children: body.children,
          specialRequests: body.specialRequests,
          primaryGuestId: body.primaryGuestId,
          version: { increment: 1 },
        },
      });
      const after = await this.get(id, tx);
      await this.audit.record({ actor, action: 'reservation.update', entity: 'reservations', entityId: id, before, after }, tx);
      return after;
    });
    this.emit(EVENTS.reservationUpdated, dto);
    return dto;
  }

  async assignRoom(actor: AuthContext, id: string, body: AssignRoomInput): Promise<ReservationDto> {
    const dto = await this.prisma.$transaction(async (tx) => {
      await this.lock(tx);
      const r = await tx.reservation.findUniqueOrThrow({ where: { id }, include: { rooms: true } });
      if (FINAL.includes(r.status)) throw new ConflictException('This reservation is closed');
      const rr = r.rooms.find((x) => x.id === body.reservationRoomId);
      if (!rr) throw new BadRequestException('That room line is not part of this reservation');
      if (body.roomId === null) {
        if (r.status === 'checked_in') throw new ConflictException('A checked-in guest must stay assigned to a room');
        await tx.reservationRoom.update({ where: { id: rr.id }, data: { roomId: null } });
      } else {
        const room = await tx.room.findUniqueOrThrow({ where: { id: body.roomId } });
        if (room.archivedAt) throw new BadRequestException('That room is archived');
        if (room.housekeepingStatus === 'out_of_order') throw new ConflictException('That room is out of order');
        if (r.status === 'checked_in' && room.housekeepingStatus === 'dirty') throw new ConflictException('Moving a guest needs a clean room');
        // Excluding this reservation, the room must be free and (for an upgrade) its type must have space.
        const others = r.rooms.filter((x) => x.id !== rr.id);
        await this.assertBookable(
          tx,
          fromDate(rr.startDate),
          fromDate(rr.endDate),
          [...others.map((o) => ({ roomTypeId: o.roomTypeId, roomId: o.roomId })), { roomTypeId: room.roomTypeId, roomId: room.id }],
          id,
        );
        await tx.reservationRoom.update({ where: { id: rr.id }, data: { roomId: room.id, roomTypeId: room.roomTypeId } });
      }
      const after = await this.get(id, tx);
      await this.audit.record(
        { actor, action: 'reservation.assign_room', entity: 'reservations', entityId: id, before: { reservationRoomId: rr.id, roomId: rr.roomId }, after: body },
        tx,
      );
      return after;
    });
    this.emit(EVENTS.reservationUpdated, dto);
    return dto;
  }

  async checkIn(actor: AuthContext, id: string): Promise<ReservationDto> {
    const dto = await this.prisma.$transaction(async (tx) => {
      const today = await this.businessDate(tx);
      const r = await tx.reservation.findUniqueOrThrow({ where: { id }, include: { rooms: { include: { room: true } } } });
      if (r.status !== 'confirmed' && r.status !== 'tentative') throw new ConflictException(`Cannot check in a ${r.status.replace('_', ' ')} reservation`);
      if (fromDate(r.arrival) > today) throw new ConflictException('Arrival is in the future — change the dates to check in early');
      if (fromDate(r.departure) <= today) throw new ConflictException('The stay has already ended — change the departure date first');
      for (const rr of r.rooms) {
        if (!rr.room) throw new ConflictException('Assign a room to every room line before check-in');
        if (rr.room.housekeepingStatus !== 'clean' && rr.room.housekeepingStatus !== 'inspected') {
          throw new ConflictException(`Room ${rr.room.number} is ${rr.room.housekeepingStatus.replace('_', ' ')} — it must be clean or inspected`);
        }
      }
      // A late check-in (arrival in the past) moves the stay start to today.
      if (fromDate(r.arrival) < today) {
        await tx.reservationRoom.updateMany({ where: { reservationId: id }, data: { startDate: toDate(today) } });
      }
      await tx.reservation.update({
        where: { id },
        data: { status: 'checked_in', checkedInAt: new Date(), arrival: fromDate(r.arrival) < today ? toDate(today) : undefined, version: { increment: 1 } },
      });
      const after = await this.get(id, tx);
      await this.audit.record({ actor, action: 'reservation.check_in', entity: 'reservations', entityId: id, after }, tx);
      return after;
    });
    this.emit(EVENTS.guestCheckedIn, dto);
    return dto;
  }

  /**
   * Shared first half of check-out: shortens an early departure to today (min. one night)
   * and posts every night not yet charged. Returns the resulting balance.
   */
  private async prepareCheckOut(tx: Tx, actor: AuthContext, id: string) {
    await this.lock(tx);
    const settings = await this.settings.getAll(tx);
    const today = localDate(settings.timezone);
    const r = await tx.reservation.findUniqueOrThrow({ where: { id }, include: { rooms: { include: { room: true, roomType: true } }, folio: true } });
    if (r.status !== 'checked_in') throw new ConflictException('Only a checked-in guest can be checked out');

    let departure = fromDate(r.departure);
    if (today < departure) {
      for (const rr of r.rooms) {
        const start = fromDate(rr.startDate);
        const end = today > start ? today : addDays(start, 1);
        if (end < fromDate(rr.endDate)) {
          await tx.reservationRoom.update({ where: { id: rr.id }, data: { endDate: toDate(end) } });
          rr.endDate = toDate(end);
        }
      }
      departure = r.rooms.reduce((m, rr) => (fromDate(rr.endDate) > m ? fromDate(rr.endDate) : m), fromDate(r.rooms[0].endDate));
      await tx.reservation.update({ where: { id }, data: { departure: toDate(departure) } });
    }
    // Post every remaining night (normally the night audit already did).
    const nightsPosted = await this.folios.postNights(tx, r, '9999-12-31', settings, actor);
    const { balance } = await this.folios.balance(tx, r.folio!.id);
    return { r, settings, today, departure, nightsPosted, balance };
  }

  /** What check-out would do right now, without changing anything. */
  async checkOutPreview(actor: AuthContext, id: string): Promise<CheckOutPreviewDto> {
    class Rollback {
      constructor(readonly value: CheckOutPreviewDto) {}
    }
    try {
      await this.prisma.$transaction(async (tx) => {
        const p = await this.prepareCheckOut(tx, actor, id);
        throw new Rollback({ departure: p.departure, nightsToPost: p.nightsPosted, balance: money(p.balance), currency: p.settings.currency });
      });
    } catch (e) {
      if (e instanceof Rollback) return e.value;
      throw e;
    }
    throw new Error('unreachable');
  }

  async checkOut(actor: AuthContext, id: string, body: CheckOutInput): Promise<ReservationDto> {
    if (body.override && !isManager(actor)) throw new ForbiddenException('Only an owner or manager can check out with a balance due');
    if (body.override && !body.reason?.trim()) throw new BadRequestException('A reason is required to check out with a balance due');
    const dto = await this.prisma.$transaction(async (tx) => {
      const { r, settings, today, balance } = await this.prepareCheckOut(tx, actor, id);
      if (!balance.isZero() && !body.override) {
        throw new ConflictException({
          message: `Balance of ${money(balance)} ${settings.currency} must be settled before check-out`,
          details: { balance: money(balance) },
        });
      }
      const invoiceNumber = r.folio!.invoiceNumber ?? (await this.nextNumber(tx, `INV-${today.slice(2, 4)}-`, 'invoice'));
      await tx.folio.update({ where: { id: r.folio!.id }, data: { status: balance.isZero() ? 'settled' : 'open', invoiceNumber } });
      await tx.reservation.update({ where: { id }, data: { status: 'checked_out', checkedOutAt: new Date(), version: { increment: 1 } } });
      for (const rr of r.rooms) {
        if (!rr.roomId) continue;
        await tx.room.update({ where: { id: rr.roomId }, data: { housekeepingStatus: 'dirty', version: { increment: 1 } } });
        await tx.housekeepingTask.create({ data: { id: randomUUID(), roomId: rr.roomId, task: 'checkout_clean', dueDate: toDate(today) } });
      }
      const after = await this.get(id, tx);
      await this.audit.record(
        {
          actor,
          action: 'reservation.check_out',
          entity: 'reservations',
          entityId: id,
          after: { ...after, balanceAtCheckout: money(balance) },
          reason: body.override ? body.reason : null,
        },
        tx,
      );
      return after;
    });
    this.emit(EVENTS.guestCheckedOut, dto);
    return dto;
  }

  /** Cancel or mark no-show: releases the rooms (room_id → null) but keeps the room type. */
  async close(actor: AuthContext, id: string, kind: 'cancelled' | 'no_show', reason: string): Promise<ReservationDto> {
    const dto = await this.prisma.$transaction(async (tx) => {
      const r = await tx.reservation.findUniqueOrThrow({ where: { id }, include: { folio: true } });
      if (r.status !== 'confirmed' && r.status !== 'tentative') {
        throw new ConflictException(`Cannot ${kind === 'cancelled' ? 'cancel' : 'mark as no-show'} a ${r.status.replace('_', ' ')} reservation`);
      }
      if (kind === 'no_show' && fromDate(r.arrival) > (await this.businessDate(tx))) {
        throw new ConflictException('The guest is not due yet');
      }
      await tx.reservationRoom.updateMany({ where: { reservationId: id }, data: { roomId: null } });
      await tx.reservation.update({ where: { id }, data: { status: kind, cancelReason: reason, version: { increment: 1 } } });
      if (r.folio) {
        const t = await this.folios.balance(tx, r.folio.id);
        // An untouched folio is voided; one with a deposit stays open for a refund or cancellation fee.
        if (t.charges.isZero() && t.payments.isZero()) await tx.folio.update({ where: { id: r.folio.id }, data: { status: 'void' } });
      }
      const after = await this.get(id, tx);
      await this.audit.record(
        { actor, action: kind === 'cancelled' ? 'reservation.cancel' : 'reservation.no_show', entity: 'reservations', entityId: id, after, reason },
        tx,
      );
      return after;
    });
    this.emit(EVENTS.reservationCancelled, dto);
    return dto;
  }
}
