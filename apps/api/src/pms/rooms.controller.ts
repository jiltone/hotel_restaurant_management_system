import { Body, Controller, Delete, Get, Param, ParseUUIDPipe, Patch, Post, Query } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import {
  createRatePlanSchema,
  createRoomSchema,
  createRoomTypeSchema,
  EVENTS,
  housekeepingStatusSchema,
  updateRatePlanSchema,
  updateRoomSchema,
  updateRoomTypeSchema,
  type CreateRatePlanInput,
  type CreateRoomInput,
  type CreateRoomTypeInput,
  type HousekeepingStatusInput,
  type RatePlanDto,
  type RoomDto,
  type RoomTypeDto,
  type UpdateRatePlanInput,
  type UpdateRoomInput,
  type UpdateRoomTypeInput,
} from '@tev/shared';
import { AuditService } from '../audit/audit.service';
import type { AuthContext } from '../common/auth-context';
import { Can, CurrentAuth } from '../common/decorators';
import { PrismaService } from '../common/prisma.service';
import { ZodPipe } from '../common/zod.pipe';
import { RealtimeService } from '../realtime/realtime.service';
import { requireManager, toDate, toRatePlanDto, toRoomDto, toRoomTypeDto } from './pms.util';

const FRONT_OFFICE = ['owner', 'manager', 'reception'] as const;

@Controller()
export class RoomsController {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly realtime: RealtimeService,
  ) {}

  private changed(kind: string, id: string) {
    this.realtime.emit({ roles: [...FRONT_OFFICE] }, EVENTS.roomsChanged, { kind }, id);
  }

  // ── Room types ──

  @Get('room-types')
  @Can('reservations', 'read')
  async listTypes(@Query('includeArchived') includeArchived?: string): Promise<RoomTypeDto[]> {
    const types = await this.prisma.roomType.findMany({
      where: includeArchived === 'true' ? {} : { archivedAt: null },
      include: { _count: { select: { rooms: { where: { archivedAt: null } } } } },
      orderBy: { name: 'asc' },
    });
    return types.map(toRoomTypeDto);
  }

  @Post('room-types')
  @Can('reservations', 'write')
  async createType(@CurrentAuth() actor: AuthContext, @Body(new ZodPipe(createRoomTypeSchema)) body: CreateRoomTypeInput) {
    requireManager(actor, 'change room types');
    const t = await this.prisma.$transaction(async (tx) => {
      const created = await tx.roomType.create({
        data: { ...body, id: body.id ?? randomUUID(), description: body.description ?? null },
      });
      await this.audit.record({ actor, action: 'room_type.create', entity: 'room_types', entityId: created.id, after: created }, tx);
      return created;
    });
    this.changed('room_type', t.id);
    return toRoomTypeDto(t);
  }

  @Patch('room-types/:id')
  @Can('reservations', 'write')
  async updateType(
    @CurrentAuth() actor: AuthContext,
    @Param('id', ParseUUIDPipe) id: string,
    @Body(new ZodPipe(updateRoomTypeSchema)) body: UpdateRoomTypeInput,
  ) {
    requireManager(actor, 'change room types');
    const { archived, ...rest } = body;
    const t = await this.prisma.$transaction(async (tx) => {
      const before = await tx.roomType.findUniqueOrThrow({ where: { id } });
      const updated = await tx.roomType.update({
        where: { id },
        data: { ...rest, ...(archived === undefined ? {} : { archivedAt: archived ? (before.archivedAt ?? new Date()) : null }) },
      });
      await this.audit.record({ actor, action: 'room_type.update', entity: 'room_types', entityId: id, before, after: updated }, tx);
      return updated;
    });
    this.changed('room_type', id);
    return toRoomTypeDto(t);
  }

  // ── Rooms ──

  @Get('rooms')
  @Can('reservations', 'read')
  async listRooms(@Query('includeArchived') includeArchived?: string): Promise<RoomDto[]> {
    const rooms = await this.prisma.room.findMany({
      where: includeArchived === 'true' ? {} : { archivedAt: null },
      include: { roomType: true },
    });
    return rooms.map(toRoomDto).sort((a, b) => a.number.localeCompare(b.number, undefined, { numeric: true }));
  }

  @Post('rooms')
  @Can('reservations', 'write')
  async createRoom(@CurrentAuth() actor: AuthContext, @Body(new ZodPipe(createRoomSchema)) body: CreateRoomInput): Promise<RoomDto> {
    requireManager(actor, 'add rooms');
    const room = await this.prisma.$transaction(async (tx) => {
      const created = await tx.room.create({
        data: {
          id: body.id ?? randomUUID(),
          roomTypeId: body.roomTypeId,
          number: body.number,
          floorOrBlock: body.floorOrBlock ?? null,
          notes: body.notes ?? null,
        },
        include: { roomType: true },
      });
      await this.audit.record({ actor, action: 'room.create', entity: 'rooms', entityId: created.id, after: toRoomDto(created) }, tx);
      return created;
    });
    this.changed('room', room.id);
    return toRoomDto(room);
  }

  @Patch('rooms/:id')
  @Can('reservations', 'write')
  async updateRoom(
    @CurrentAuth() actor: AuthContext,
    @Param('id', ParseUUIDPipe) id: string,
    @Body(new ZodPipe(updateRoomSchema)) body: UpdateRoomInput,
  ): Promise<RoomDto> {
    requireManager(actor, 'change rooms');
    const { archived, ...rest } = body;
    const room = await this.prisma.$transaction(async (tx) => {
      const before = await tx.room.findUniqueOrThrow({ where: { id }, include: { roomType: true } });
      const updated = await tx.room.update({
        where: { id },
        data: {
          ...rest,
          version: { increment: 1 },
          ...(archived === undefined ? {} : { archivedAt: archived ? (before.archivedAt ?? new Date()) : null }),
        },
        include: { roomType: true },
      });
      await this.audit.record(
        { actor, action: 'room.update', entity: 'rooms', entityId: id, before: toRoomDto(before), after: toRoomDto(updated) },
        tx,
      );
      return updated;
    });
    this.changed('room', id);
    return toRoomDto(room);
  }

  @Patch('rooms/:id/housekeeping')
  @Can('housekeeping', 'write')
  async setHousekeeping(
    @CurrentAuth() actor: AuthContext,
    @Param('id', ParseUUIDPipe) id: string,
    @Body(new ZodPipe(housekeepingStatusSchema)) body: HousekeepingStatusInput,
  ): Promise<RoomDto> {
    const room = await this.prisma.$transaction(async (tx) => {
      const before = await tx.room.findUniqueOrThrow({ where: { id } });
      const updated = await tx.room.update({
        where: { id },
        data: {
          housekeepingStatus: body.status,
          ...(body.notes !== undefined ? { notes: body.notes } : {}),
          version: { increment: 1 },
        },
        include: { roomType: true },
      });
      await this.audit.record(
        {
          actor,
          action: 'room.housekeeping',
          entity: 'rooms',
          entityId: id,
          before: { housekeepingStatus: before.housekeepingStatus },
          after: { housekeepingStatus: updated.housekeepingStatus },
        },
        tx,
      );
      return updated;
    });
    const dto = toRoomDto(room);
    this.realtime.emit({ roles: [...FRONT_OFFICE] }, EVENTS.roomHousekeepingChanged, dto, id);
    return dto;
  }

  // ── Rate plans ──

  @Get('rate-plans')
  @Can('reservations', 'read')
  async listPlans(@Query('roomTypeId') roomTypeId?: string): Promise<RatePlanDto[]> {
    const plans = await this.prisma.ratePlan.findMany({
      where: roomTypeId ? { roomTypeId } : {},
      orderBy: [{ roomTypeId: 'asc' }, { validFrom: 'asc' }, { name: 'asc' }],
    });
    return plans.map(toRatePlanDto);
  }

  @Post('rate-plans')
  @Can('reservations', 'write')
  async createPlan(@CurrentAuth() actor: AuthContext, @Body(new ZodPipe(createRatePlanSchema)) body: CreateRatePlanInput) {
    requireManager(actor, 'change rate plans');
    const plan = await this.prisma.$transaction(async (tx) => {
      const created = await tx.ratePlan.create({
        data: { ...body, id: body.id ?? randomUUID(), validFrom: toDate(body.validFrom), validTo: toDate(body.validTo) },
      });
      await this.audit.record({ actor, action: 'rate_plan.create', entity: 'rate_plans', entityId: created.id, after: created }, tx);
      return created;
    });
    this.changed('rate_plan', plan.id);
    return toRatePlanDto(plan);
  }

  @Patch('rate-plans/:id')
  @Can('reservations', 'write')
  async updatePlan(
    @CurrentAuth() actor: AuthContext,
    @Param('id', ParseUUIDPipe) id: string,
    @Body(new ZodPipe(updateRatePlanSchema)) body: UpdateRatePlanInput,
  ) {
    requireManager(actor, 'change rate plans');
    const plan = await this.prisma.$transaction(async (tx) => {
      const before = await tx.ratePlan.findUniqueOrThrow({ where: { id } });
      const updated = await tx.ratePlan.update({
        where: { id },
        data: {
          ...body,
          validFrom: body.validFrom ? toDate(body.validFrom) : undefined,
          validTo: body.validTo ? toDate(body.validTo) : undefined,
        },
      });
      await this.audit.record({ actor, action: 'rate_plan.update', entity: 'rate_plans', entityId: id, before, after: updated }, tx);
      return updated;
    });
    this.changed('rate_plan', id);
    return toRatePlanDto(plan);
  }

  @Delete('rate-plans/:id')
  @Can('reservations', 'write')
  async deletePlan(@CurrentAuth() actor: AuthContext, @Param('id', ParseUUIDPipe) id: string) {
    requireManager(actor, 'change rate plans');
    await this.prisma.$transaction(async (tx) => {
      const before = await tx.ratePlan.findUniqueOrThrow({ where: { id } });
      await tx.ratePlan.delete({ where: { id } }); // FK error (→ 400) if bookings use it
      await this.audit.record({ actor, action: 'rate_plan.delete', entity: 'rate_plans', entityId: id, before }, tx);
    });
    this.changed('rate_plan', id);
    return { ok: true };
  }
}
