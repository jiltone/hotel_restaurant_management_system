import { Body, Controller, Get, HttpCode, Param, ParseUUIDPipe, Patch, Post, Query } from '@nestjs/common';
import {
  assignRoomSchema,
  availabilityQuerySchema,
  calendarQuerySchema,
  checkOutSchema,
  createReservationSchema,
  isoDate,
  nightAuditRunSchema,
  reasonSchema,
  reservationListQuerySchema,
  updateReservationSchema,
  type AssignRoomInput,
  type AvailabilityDto,
  type AvailabilityQuery,
  type CalendarDto,
  type CalendarQuery,
  type CheckOutInput,
  type CreateReservationInput,
  type FrontDeskDto,
  type NightAuditResultDto,
  type NightAuditRunInput,
  type ReasonInput,
  type ReservationDto,
  type ReservationListQuery,
  type ReservationSummaryDto,
  type UpdateReservationInput,
} from '@tev/shared';
import type { AuthContext } from '../common/auth-context';
import { Can, CurrentAuth } from '../common/decorators';
import { PrismaService } from '../common/prisma.service';
import { ZodPipe } from '../common/zod.pipe';
import { NightAuditService } from './night-audit.service';
import { requireManager } from './pms.util';
import { ReservationsService } from './reservations.service';

@Controller()
export class ReservationsController {
  constructor(
    private readonly prisma: PrismaService,
    private readonly reservations: ReservationsService,
    private readonly nightAudit: NightAuditService,
  ) {}

  @Get('availability')
  @Can('reservations', 'read')
  availability(@Query(new ZodPipe(availabilityQuerySchema)) q: AvailabilityQuery): Promise<AvailabilityDto> {
    return this.reservations.availability(this.prisma, q.from, q.to, q.excludeReservationId);
  }

  @Get('calendar')
  @Can('reservations', 'read')
  calendar(@Query(new ZodPipe(calendarQuerySchema)) q: CalendarQuery): Promise<CalendarDto> {
    return this.reservations.calendar(q.from, q.to);
  }

  @Get('front-desk')
  @Can('reservations', 'read')
  frontDesk(@Query('date', new ZodPipe(isoDate.optional())) date?: string): Promise<FrontDeskDto> {
    return this.reservations.frontDesk(date);
  }

  @Get('reservations')
  @Can('reservations', 'read')
  list(@Query(new ZodPipe(reservationListQuerySchema)) q: ReservationListQuery): Promise<ReservationSummaryDto[]> {
    return this.reservations.list(q);
  }

  @Get('reservations/:id')
  @Can('reservations', 'read')
  get(@Param('id', ParseUUIDPipe) id: string): Promise<ReservationDto> {
    return this.reservations.get(id);
  }

  @Post('reservations')
  @Can('reservations', 'write')
  create(@CurrentAuth() actor: AuthContext, @Body(new ZodPipe(createReservationSchema)) body: CreateReservationInput) {
    return this.reservations.create(actor, body);
  }

  @Patch('reservations/:id')
  @Can('reservations', 'write')
  update(
    @CurrentAuth() actor: AuthContext,
    @Param('id', ParseUUIDPipe) id: string,
    @Body(new ZodPipe(updateReservationSchema)) body: UpdateReservationInput,
  ) {
    return this.reservations.update(actor, id, body);
  }

  @Post('reservations/:id/assign-room')
  @HttpCode(200)
  @Can('reservations', 'write')
  assignRoom(@CurrentAuth() actor: AuthContext, @Param('id', ParseUUIDPipe) id: string, @Body(new ZodPipe(assignRoomSchema)) body: AssignRoomInput) {
    return this.reservations.assignRoom(actor, id, body);
  }

  @Post('reservations/:id/check-in')
  @HttpCode(200)
  @Can('reservations', 'write')
  checkIn(@CurrentAuth() actor: AuthContext, @Param('id', ParseUUIDPipe) id: string) {
    return this.reservations.checkIn(actor, id);
  }

  @Post('reservations/:id/check-out')
  @HttpCode(200)
  @Can('reservations', 'write')
  checkOut(@CurrentAuth() actor: AuthContext, @Param('id', ParseUUIDPipe) id: string, @Body(new ZodPipe(checkOutSchema)) body: CheckOutInput) {
    return this.reservations.checkOut(actor, id, body);
  }

  @Get('reservations/:id/check-out-preview')
  @Can('reservations', 'write')
  checkOutPreview(@CurrentAuth() actor: AuthContext, @Param('id', ParseUUIDPipe) id: string) {
    return this.reservations.checkOutPreview(actor, id);
  }

  @Post('reservations/:id/cancel')
  @HttpCode(200)
  @Can('reservations', 'write')
  cancel(@CurrentAuth() actor: AuthContext, @Param('id', ParseUUIDPipe) id: string, @Body(new ZodPipe(reasonSchema)) body: ReasonInput) {
    return this.reservations.close(actor, id, 'cancelled', body.reason);
  }

  @Post('reservations/:id/no-show')
  @HttpCode(200)
  @Can('reservations', 'write')
  noShow(@CurrentAuth() actor: AuthContext, @Param('id', ParseUUIDPipe) id: string, @Body(new ZodPipe(reasonSchema)) body: ReasonInput) {
    return this.reservations.close(actor, id, 'no_show', body.reason);
  }

  @Post('night-audit/run')
  @HttpCode(200)
  @Can('folios', 'write')
  async runNightAudit(@CurrentAuth() actor: AuthContext, @Body(new ZodPipe(nightAuditRunSchema)) body: NightAuditRunInput): Promise<NightAuditResultDto> {
    requireManager(actor, 'run the night audit');
    return this.nightAudit.run(body.businessDate ?? (await this.nightAudit.closedBusinessDate()), actor);
  }
}
