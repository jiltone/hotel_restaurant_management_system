import { Body, Controller, Get, HttpCode, Param, ParseUUIDPipe, Patch, Post, Query } from '@nestjs/common';
import {
  addOrderItemsSchema,
  createOrderSchema,
  kotListSchema,
  kotStatusSchema,
  orderListSchema,
  transferOrderSchema,
  updateOrderSchema,
  voidItemSchema,
  type AddOrderItemsInput,
  type CreateOrderInput,
  type InHouseGuestDto,
  type KotDto,
  type KotListQuery,
  type KotStatusInput,
  type OrderDto,
  type OrderListQuery,
  type OrderSummaryDto,
  type TransferOrderInput,
  type UpdateOrderInput,
  type VoidItemInput,
} from '@tev/shared';
import type { AuthContext } from '../common/auth-context';
import { Can, CurrentAuth } from '../common/decorators';
import { ZodPipe } from '../common/zod.pipe';
import { OrdersService } from './orders.service';

@Controller()
export class OrdersController {
  constructor(private readonly orders: OrdersService) {}

  @Get('orders')
  @Can('orders', 'read')
  list(@Query(new ZodPipe(orderListSchema)) q: OrderListQuery): Promise<OrderSummaryDto[]> {
    return this.orders.list(q);
  }

  @Get('orders/:id')
  @Can('orders', 'read')
  get(@Param('id', ParseUUIDPipe) id: string): Promise<OrderDto> {
    return this.orders.get(id);
  }

  @Post('orders')
  @Can('orders', 'write')
  create(@CurrentAuth() actor: AuthContext, @Body(new ZodPipe(createOrderSchema)) body: CreateOrderInput) {
    return this.orders.create(actor, body);
  }

  @Patch('orders/:id')
  @Can('orders', 'write')
  update(@CurrentAuth() actor: AuthContext, @Param('id', ParseUUIDPipe) id: string, @Body(new ZodPipe(updateOrderSchema)) body: UpdateOrderInput) {
    return this.orders.update(actor, id, body);
  }

  @Post('orders/:id/items')
  @Can('orders', 'write')
  addItems(@CurrentAuth() actor: AuthContext, @Param('id', ParseUUIDPipe) id: string, @Body(new ZodPipe(addOrderItemsSchema)) body: AddOrderItemsInput) {
    return this.orders.addItems(actor, id, body.items);
  }

  @Post('orders/:id/items/:itemId/void')
  @HttpCode(200)
  @Can('orders', 'write')
  voidItem(
    @CurrentAuth() actor: AuthContext,
    @Param('id', ParseUUIDPipe) id: string,
    @Param('itemId', ParseUUIDPipe) itemId: string,
    @Body(new ZodPipe(voidItemSchema)) body: VoidItemInput,
  ) {
    return this.orders.voidItem(actor, id, itemId, body.reason);
  }

  @Post('orders/:id/send')
  @HttpCode(200)
  @Can('orders', 'write')
  send(@CurrentAuth() actor: AuthContext, @Param('id', ParseUUIDPipe) id: string) {
    return this.orders.send(actor, id);
  }

  @Post('orders/:id/transfer')
  @HttpCode(200)
  @Can('orders', 'write')
  transfer(@CurrentAuth() actor: AuthContext, @Param('id', ParseUUIDPipe) id: string, @Body(new ZodPipe(transferOrderSchema)) body: TransferOrderInput) {
    return this.orders.transfer(actor, id, body.tableId);
  }

  @Post('orders/:id/void')
  @HttpCode(200)
  @Can('orders', 'write')
  voidOrder(@CurrentAuth() actor: AuthContext, @Param('id', ParseUUIDPipe) id: string, @Body(new ZodPipe(voidItemSchema)) body: VoidItemInput) {
    return this.orders.voidOrder(actor, id, body.reason);
  }

  /** Checked-in guests, for room service and posting bills to a room. */
  @Get('pos/in-house')
  @Can('orders', 'read')
  inHouse(): Promise<InHouseGuestDto[]> {
    return this.orders.inHouse();
  }

  // ── Kitchen display ──

  @Get('kots')
  @Can('kots', 'read')
  kots(@Query(new ZodPipe(kotListSchema)) q: KotListQuery): Promise<KotDto[]> {
    return this.orders.kots(q);
  }

  @Patch('kots/:id')
  @Can('kots', 'read')
  setStatus(@CurrentAuth() actor: AuthContext, @Param('id', ParseUUIDPipe) id: string, @Body(new ZodPipe(kotStatusSchema)) body: KotStatusInput) {
    return this.orders.setKotStatus(actor, id, body.status);
  }

  /** Records a (re)print and returns the ticket to print. */
  @Post('kots/:id/reprint')
  @HttpCode(200)
  @Can('kots', 'read')
  reprint(@CurrentAuth() actor: AuthContext, @Param('id', ParseUUIDPipe) id: string) {
    return this.orders.printed(actor, id);
  }
}
