import { Body, Controller, Get, Param, ParseUUIDPipe, Patch, Post, Query } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import type { Prisma } from '@prisma/client';
import {
  createGuestSchema,
  EVENTS,
  updateGuestSchema,
  type CreateGuestInput,
  type GuestDto,
  type ReservationSummaryDto,
  type UpdateGuestInput,
} from '@tev/shared';
import { AuditService } from '../audit/audit.service';
import type { AuthContext } from '../common/auth-context';
import { Can, CurrentAuth } from '../common/decorators';
import { PrismaService } from '../common/prisma.service';
import { ZodPipe } from '../common/zod.pipe';
import { RealtimeService } from '../realtime/realtime.service';
import { reservationInclude, toDate, toGuestDto, toReservationSummary, type Tx } from './pms.util';

export function guestData(g: CreateGuestInput | UpdateGuestInput) {
  return {
    fullName: g.fullName,
    phone: g.phone,
    email: g.email,
    country: g.country,
    passportOrNic: g.passportOrNic,
    notes: g.notes,
    dateOfBirth: g.dateOfBirth === undefined ? undefined : g.dateOfBirth === null ? null : toDate(g.dateOfBirth),
  };
}

export async function createGuest(tx: Tx, g: CreateGuestInput) {
  return tx.guest.create({ data: { ...guestData(g), fullName: g.fullName, id: g.id ?? randomUUID() } });
}

@Controller('guests')
export class GuestsController {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly realtime: RealtimeService,
  ) {}

  /** Search by name, phone, email or passport/NIC. */
  @Get()
  @Can('reservations', 'read')
  async list(@Query('q') q?: string, @Query('limit') limit?: string): Promise<GuestDto[]> {
    const term = q?.trim();
    const where: Prisma.GuestWhereInput = term
      ? {
          OR: [
            { fullName: { contains: term, mode: 'insensitive' } },
            { phone: { contains: term.replace(/\s+/g, '') } },
            { email: { contains: term, mode: 'insensitive' } },
            { passportOrNic: { contains: term, mode: 'insensitive' } },
          ],
        }
      : {};
    const guests = await this.prisma.guest.findMany({
      where,
      include: { _count: { select: { reservations: true } } },
      orderBy: term ? { fullName: 'asc' } : { createdAt: 'desc' },
      take: Math.min(Number(limit) || 50, 200),
    });
    return guests.map((g) => toGuestDto(g, g._count.reservations));
  }

  @Get(':id')
  @Can('reservations', 'read')
  async get(@Param('id', ParseUUIDPipe) id: string): Promise<GuestDto & { reservations: ReservationSummaryDto[] }> {
    const g = await this.prisma.guest.findUniqueOrThrow({ where: { id } });
    const reservations = await this.prisma.reservation.findMany({
      where: { primaryGuestId: id },
      include: reservationInclude,
      orderBy: { arrival: 'desc' },
      take: 50,
    });
    return { ...toGuestDto(g, reservations.length), reservations: reservations.map(toReservationSummary) };
  }

  @Post()
  @Can('reservations', 'write')
  async create(@CurrentAuth() actor: AuthContext, @Body(new ZodPipe(createGuestSchema)) body: CreateGuestInput): Promise<GuestDto> {
    const g = await this.prisma.$transaction(async (tx) => {
      const created = await createGuest(tx, body);
      await this.audit.record({ actor, action: 'guest.create', entity: 'guests', entityId: created.id, after: created }, tx);
      return created;
    });
    const dto = toGuestDto(g, 0);
    this.realtime.emit({ roles: ['owner', 'manager', 'reception'] }, EVENTS.guestUpdated, dto, dto.id);
    return dto;
  }

  @Patch(':id')
  @Can('reservations', 'write')
  async update(
    @CurrentAuth() actor: AuthContext,
    @Param('id', ParseUUIDPipe) id: string,
    @Body(new ZodPipe(updateGuestSchema)) body: UpdateGuestInput,
  ): Promise<GuestDto> {
    const g = await this.prisma.$transaction(async (tx) => {
      const before = await tx.guest.findUniqueOrThrow({ where: { id } });
      const updated = await tx.guest.update({ where: { id }, data: guestData(body) });
      await this.audit.record({ actor, action: 'guest.update', entity: 'guests', entityId: id, before, after: updated }, tx);
      return updated;
    });
    const dto = toGuestDto(g);
    this.realtime.emit({ roles: ['owner', 'manager', 'reception'] }, EVENTS.guestUpdated, dto, id);
    return dto;
  }
}
