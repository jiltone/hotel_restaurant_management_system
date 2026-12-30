import { Body, Controller, Get, HttpCode, Param, ParseUUIDPipe, Post } from '@nestjs/common';
import {
  createChargeSchema,
  createPaymentSchema,
  EVENTS,
  reasonSchema,
  type CreateChargeInput,
  type CreatePaymentInput,
  type FolioDto,
  type InvoiceDto,
  type ReasonInput,
} from '@tev/shared';
import type { AuthContext } from '../common/auth-context';
import { Can, CurrentAuth } from '../common/decorators';
import { ZodPipe } from '../common/zod.pipe';
import { RealtimeService } from '../realtime/realtime.service';
import { FoliosService } from './folios.service';
import { ReservationsService } from './reservations.service';

@Controller('folios')
export class FoliosController {
  constructor(
    private readonly folios: FoliosService,
    private readonly reservations: ReservationsService,
    private readonly realtime: RealtimeService,
  ) {}

  private changed(dto: FolioDto) {
    this.realtime.emit({ roles: ['owner', 'manager', 'reception'] }, EVENTS.folioUpdated, { folioId: dto.id, reservationId: dto.reservationId }, dto.id);
    return dto;
  }

  @Get(':id')
  @Can('folios', 'read')
  get(@Param('id', ParseUUIDPipe) id: string): Promise<FolioDto> {
    return this.folios.get(id);
  }

  @Get(':id/invoice')
  @Can('folios', 'read')
  invoice(@Param('id', ParseUUIDPipe) id: string): Promise<InvoiceDto> {
    return this.folios.invoice(id);
  }

  @Post(':id/charges')
  @Can('folios', 'write')
  async addCharge(@CurrentAuth() actor: AuthContext, @Param('id', ParseUUIDPipe) id: string, @Body(new ZodPipe(createChargeSchema)) body: CreateChargeInput) {
    return this.changed(await this.folios.addCharge(actor, id, body, await this.reservations.businessDate()));
  }

  @Post(':id/charges/:chargeId/void')
  @HttpCode(200)
  @Can('folios', 'write')
  async voidCharge(
    @CurrentAuth() actor: AuthContext,
    @Param('id', ParseUUIDPipe) id: string,
    @Param('chargeId', ParseUUIDPipe) chargeId: string,
    @Body(new ZodPipe(reasonSchema)) body: ReasonInput,
  ) {
    return this.changed(await this.folios.voidCharge(actor, id, chargeId, body.reason));
  }

  @Post(':id/payments')
  @Can('folios', 'write')
  async addPayment(@CurrentAuth() actor: AuthContext, @Param('id', ParseUUIDPipe) id: string, @Body(new ZodPipe(createPaymentSchema)) body: CreatePaymentInput) {
    return this.changed(await this.folios.addPayment(actor, id, body));
  }
}
