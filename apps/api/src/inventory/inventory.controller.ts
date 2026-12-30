import { Body, Controller, Get, HttpCode, NotFoundException, Param, ParseUUIDPipe, Patch, Post, Put, Query } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import {
  cancelPurchaseOrderSchema,
  createMovementSchema,
  createPurchaseOrderSchema,
  createStockCountSchema,
  createStockItemSchema,
  createSupplierSchema,
  EVENTS,
  movementListSchema,
  purchaseOrderListSchema,
  receivePurchaseOrderSchema,
  replaceRecipeSchema,
  stockItemListSchema,
  updatePurchaseOrderSchema,
  updateStockItemSchema,
  updateSupplierSchema,
  type CancelPurchaseOrderInput,
  type CreateMovementInput,
  type CreatePurchaseOrderInput,
  type CreateStockCountInput,
  type CreateStockItemInput,
  type CreateSupplierInput,
  type MovementListQuery,
  type PurchaseOrderListQuery,
  type ReceivePurchaseOrderInput,
  type ReplaceRecipeInput,
  type StockItemListQuery,
  type SupplierDto,
  type UpdatePurchaseOrderInput,
  type UpdateStockItemInput,
  type UpdateSupplierInput,
} from '@tev/shared';
import { AuditService } from '../audit/audit.service';
import type { AuthContext } from '../common/auth-context';
import { Can, CurrentAuth } from '../common/decorators';
import { PrismaService } from '../common/prisma.service';
import { ZodPipe } from '../common/zod.pipe';
import { RealtimeService } from '../realtime/realtime.service';
import { STOCK_AUDIENCE, toSupplierDto } from './inventory.util';
import { PurchaseOrdersService } from './purchase-orders.service';
import { StockService } from './stock.service';

const supplierInclude = { _count: { select: { stockItems: true } } } as const;

@Controller()
export class InventoryController {
  constructor(
    private readonly stock: StockService,
    private readonly pos: PurchaseOrdersService,
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly realtime: RealtimeService,
  ) {}

  // ── Stock items ──

  /** `?belowReorder=true` gives the low-stock list. */
  @Get('stock-items')
  @Can('inventory', 'read')
  items(@Query(new ZodPipe(stockItemListSchema)) q: StockItemListQuery) {
    return this.stock.list(q);
  }

  @Get('stock-items/:id')
  @Can('inventory', 'read')
  item(@Param('id', ParseUUIDPipe) id: string, @Query(new ZodPipe(movementListSchema)) q: MovementListQuery) {
    return this.stock.get(id, q.limit);
  }

  @Post('stock-items')
  @Can('inventory', 'write')
  createItem(@CurrentAuth() actor: AuthContext, @Body(new ZodPipe(createStockItemSchema)) body: CreateStockItemInput) {
    return this.stock.create(actor, body);
  }

  @Patch('stock-items/:id')
  @Can('inventory', 'write')
  updateItem(@CurrentAuth() actor: AuthContext, @Param('id', ParseUUIDPipe) id: string, @Body(new ZodPipe(updateStockItemSchema)) body: UpdateStockItemInput) {
    return this.stock.update(actor, id, body);
  }

  @Get('stock-items/:id/movements')
  @Can('inventory', 'read')
  async movements(@Param('id', ParseUUIDPipe) id: string, @Query(new ZodPipe(movementListSchema)) q: MovementListQuery) {
    return (await this.stock.get(id, q.limit)).movements;
  }

  /** Wastage, housekeeping use, cash purchases and adjustments. Returns the updated item. */
  @Post('stock-items/:id/movements')
  @Can('inventory', 'write')
  record(@CurrentAuth() actor: AuthContext, @Param('id', ParseUUIDPipe) id: string, @Body(new ZodPipe(createMovementSchema)) body: CreateMovementInput) {
    return this.stock.record(actor, id, body);
  }

  // ── Recipes ──

  /** Every menu item with its recipe and food cost. */
  @Get('recipes')
  @Can('inventory', 'read')
  recipes() {
    return this.stock.recipes();
  }

  @Get('menu/items/:id/recipe')
  @Can('inventory', 'read')
  recipe(@Param('id', ParseUUIDPipe) id: string) {
    return this.stock.recipe(id);
  }

  @Put('menu/items/:id/recipe')
  @Can('inventory', 'write')
  replaceRecipe(@CurrentAuth() actor: AuthContext, @Param('id', ParseUUIDPipe) id: string, @Body(new ZodPipe(replaceRecipeSchema)) body: ReplaceRecipeInput) {
    return this.stock.replaceRecipe(actor, id, body);
  }

  // ── Stock counts ──

  @Get('stock-counts')
  @Can('inventory', 'read')
  counts() {
    return this.stock.counts();
  }

  @Get('stock-counts/:id')
  @Can('inventory', 'read')
  count(@Param('id', ParseUUIDPipe) id: string) {
    return this.stock.getCount(id);
  }

  @Post('stock-counts')
  @Can('inventory', 'write')
  createCount(@CurrentAuth() actor: AuthContext, @Body(new ZodPipe(createStockCountSchema)) body: CreateStockCountInput) {
    return this.stock.count(actor, body);
  }

  // ── Suppliers ──

  @Get('suppliers')
  @Can('inventory', 'read')
  async suppliers(@Query('includeArchived') includeArchived?: string): Promise<SupplierDto[]> {
    const rows = await this.prisma.supplier.findMany({ where: includeArchived === 'true' ? {} : { archivedAt: null }, include: supplierInclude, orderBy: { name: 'asc' } });
    return rows.map(toSupplierDto);
  }

  @Post('suppliers')
  @Can('inventory', 'write')
  async createSupplier(@CurrentAuth() actor: AuthContext, @Body(new ZodPipe(createSupplierSchema)) body: CreateSupplierInput): Promise<SupplierDto> {
    const s = await this.prisma.$transaction(async (tx) => {
      const created = await tx.supplier.create({ data: { ...body, id: body.id ?? randomUUID() }, include: supplierInclude });
      await this.audit.record({ actor, action: 'supplier.create', entity: 'suppliers', entityId: created.id, after: created }, tx);
      return created;
    });
    this.realtime.emit({ roles: [...STOCK_AUDIENCE] }, EVENTS.suppliersChanged, {}, s.id);
    return toSupplierDto(s);
  }

  @Patch('suppliers/:id')
  @Can('inventory', 'write')
  async updateSupplier(@CurrentAuth() actor: AuthContext, @Param('id', ParseUUIDPipe) id: string, @Body(new ZodPipe(updateSupplierSchema)) body: UpdateSupplierInput): Promise<SupplierDto> {
    const { archived, ...rest } = body;
    const s = await this.prisma.$transaction(async (tx) => {
      const before = await tx.supplier.findUnique({ where: { id } });
      if (!before) throw new NotFoundException('Supplier not found');
      const after = await tx.supplier.update({
        where: { id },
        data: { ...rest, ...(archived === undefined ? {} : { archivedAt: archived ? new Date() : null }) },
        include: supplierInclude,
      });
      await this.audit.record({ actor, action: 'supplier.update', entity: 'suppliers', entityId: id, before, after }, tx);
      return after;
    });
    this.realtime.emit({ roles: [...STOCK_AUDIENCE] }, EVENTS.suppliersChanged, {}, id);
    return toSupplierDto(s);
  }

  // ── Purchase orders ──

  @Get('purchase-orders')
  @Can('inventory', 'read')
  orders(@Query(new ZodPipe(purchaseOrderListSchema)) q: PurchaseOrderListQuery) {
    return this.pos.list(q);
  }

  @Get('purchase-orders/:id')
  @Can('inventory', 'read')
  order(@Param('id', ParseUUIDPipe) id: string) {
    return this.pos.get(id);
  }

  @Post('purchase-orders')
  @Can('inventory', 'write')
  createOrder(@CurrentAuth() actor: AuthContext, @Body(new ZodPipe(createPurchaseOrderSchema)) body: CreatePurchaseOrderInput) {
    return this.pos.create(actor, body);
  }

  @Patch('purchase-orders/:id')
  @Can('inventory', 'write')
  updateOrder(@CurrentAuth() actor: AuthContext, @Param('id', ParseUUIDPipe) id: string, @Body(new ZodPipe(updatePurchaseOrderSchema)) body: UpdatePurchaseOrderInput) {
    return this.pos.update(actor, id, body);
  }

  @Post('purchase-orders/:id/order')
  @HttpCode(200)
  @Can('inventory', 'write')
  place(@CurrentAuth() actor: AuthContext, @Param('id', ParseUUIDPipe) id: string) {
    return this.pos.place(actor, id);
  }

  /** Partial receipts allowed; each becomes `purchase` movements. */
  @Post('purchase-orders/:id/receive')
  @HttpCode(200)
  @Can('inventory', 'write')
  receive(@CurrentAuth() actor: AuthContext, @Param('id', ParseUUIDPipe) id: string, @Body(new ZodPipe(receivePurchaseOrderSchema)) body: ReceivePurchaseOrderInput) {
    return this.pos.receive(actor, id, body);
  }

  @Post('purchase-orders/:id/cancel')
  @HttpCode(200)
  @Can('inventory', 'write')
  cancel(@CurrentAuth() actor: AuthContext, @Param('id', ParseUUIDPipe) id: string, @Body(new ZodPipe(cancelPurchaseOrderSchema)) body: CancelPurchaseOrderInput) {
    return this.pos.cancel(actor, id, body.reason);
  }

  @Post('purchase-orders/:id/close')
  @HttpCode(200)
  @Can('inventory', 'write')
  close(@CurrentAuth() actor: AuthContext, @Param('id', ParseUUIDPipe) id: string, @Body(new ZodPipe(cancelPurchaseOrderSchema)) body: CancelPurchaseOrderInput) {
    return this.pos.close(actor, id, body.reason);
  }
}
