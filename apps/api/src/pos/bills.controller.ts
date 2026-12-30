import { Body, Controller, Get, HttpCode, Param, ParseUUIDPipe, Patch, Post, Query } from '@nestjs/common';
import {
  billListSchema,
  createBillSchema,
  createPaymentSchema,
  postToRoomSchema,
  reasonSchema,
  updateBillSchema,
  type BillDto,
  type BillListQuery,
  type BillSummaryDto,
  type CreateBillInput,
  type CreatePaymentInput,
  type PostToRoomInput,
  type ReasonInput,
  type ReceiptDto,
  type UpdateBillInput,
} from '@tev/shared';
import type { AuthContext } from '../common/auth-context';
import { Can, CurrentAuth } from '../common/decorators';
import { ZodPipe } from '../common/zod.pipe';
import { BillsService } from './bills.service';

@Controller('bills')
export class BillsController {
  constructor(private readonly bills: BillsService) {}

  @Get()
  @Can('orders', 'read')
  list(@Query(new ZodPipe(billListSchema)) q: BillListQuery): Promise<BillSummaryDto[]> {
    return this.bills.list(q);
  }

  @Get(':id')
  @Can('orders', 'read')
  get(@Param('id', ParseUUIDPipe) id: string): Promise<BillDto> {
    return this.bills.get(id);
  }

  @Get(':id/receipt')
  @Can('orders', 'read')
  receipt(@Param('id', ParseUUIDPipe) id: string): Promise<ReceiptDto> {
    return this.bills.receipt(id);
  }

  @Post()
  @Can('orders', 'write')
  create(@CurrentAuth() actor: AuthContext, @Body(new ZodPipe(createBillSchema)) body: CreateBillInput) {
    return this.bills.create(actor, body);
  }

  @Patch(':id')
  @Can('orders', 'write')
  update(@CurrentAuth() actor: AuthContext, @Param('id', ParseUUIDPipe) id: string, @Body(new ZodPipe(updateBillSchema)) body: UpdateBillInput) {
    return this.bills.updateDiscount(actor, id, body.discount, body.discountReason);
  }

  @Post(':id/payments')
  @Can('orders', 'write')
  pay(@CurrentAuth() actor: AuthContext, @Param('id', ParseUUIDPipe) id: string, @Body(new ZodPipe(createPaymentSchema)) body: CreatePaymentInput) {
    return this.bills.addPayment(actor, id, body);
  }

  @Post(':id/post-to-room')
  @HttpCode(200)
  @Can('orders', 'write')
  postToRoom(@CurrentAuth() actor: AuthContext, @Param('id', ParseUUIDPipe) id: string, @Body(new ZodPipe(postToRoomSchema)) body: PostToRoomInput) {
    return this.bills.postToRoom(actor, id, body.reservationId);
  }

  @Post(':id/void')
  @HttpCode(200)
  @Can('orders', 'write')
  void(@CurrentAuth() actor: AuthContext, @Param('id', ParseUUIDPipe) id: string, @Body(new ZodPipe(reasonSchema)) body: ReasonInput) {
    return this.bills.void(actor, id, body.reason);
  }
}
