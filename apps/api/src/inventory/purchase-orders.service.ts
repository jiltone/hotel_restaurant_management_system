import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import type { Prisma } from '@prisma/client';
import {
  EVENTS,
  localDate,
  type CreatePurchaseOrderInput,
  type PoStatus,
  type PurchaseOrderDto,
  type PurchaseOrderListQuery,
  type PurchaseOrderSummaryDto,
  type ReceivePurchaseOrderInput,
  type UpdatePurchaseOrderInput,
} from '@tev/shared';
import { AuditService } from '../audit/audit.service';
import type { AuthContext } from '../common/auth-context';
import { PrismaService } from '../common/prisma.service';
import { RealtimeService } from '../realtime/realtime.service';
import { SettingsService } from '../settings/settings.service';
import { D, iso, money, optDate, round2, toDate, type Tx } from '../pms/pms.util';
import { userNames } from '../pos/pos.util';
import { lockInventory, nextInvNumber, qty, STOCK_AUDIENCE } from './inventory.util';
import { StockEffects, StockService } from './stock.service';

const poInclude = {
  supplier: { select: { name: true } },
  lines: { include: { stockItem: { select: { name: true, unit: true } } }, orderBy: { createdAt: 'asc' } },
} satisfies Prisma.PurchaseOrderInclude;
type PoFull = Prisma.PurchaseOrderGetPayload<{ include: typeof poInclude }>;

const OPEN: PoStatus[] = ['draft', 'ordered', 'partially_received'];

@Injectable()
export class PurchaseOrdersService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly realtime: RealtimeService,
    private readonly settings: SettingsService,
    private readonly stock: StockService,
  ) {}

  async list(q: PurchaseOrderListQuery): Promise<PurchaseOrderSummaryDto[]> {
    const where: Prisma.PurchaseOrderWhereInput = {};
    if (q.status === 'open') where.status = { in: OPEN };
    else if (q.status !== 'all') where.status = q.status;
    if (q.supplierId) where.supplierId = q.supplierId;
    const pos = await this.prisma.purchaseOrder.findMany({ where, include: poInclude, orderBy: { number: 'desc' }, take: 300 });
    return pos.map((p) => this.summary(p));
  }

  async get(id: string): Promise<PurchaseOrderDto> {
    const p = await this.prisma.purchaseOrder.findUnique({ where: { id }, include: poInclude });
    if (!p) throw new NotFoundException('Purchase order not found');
    const received = await this.prisma.stockMovement.findMany({
      where: { sourcePoId: id, kind: 'purchase' },
      include: { stockItem: { select: { name: true, unit: true } } },
      orderBy: { createdAt: 'asc' },
    });
    const names = await userNames(this.prisma, [p.createdBy, ...received.map((m) => m.createdBy)]);
    // The lines of one delivery are written with the same created_at.
    const receipts = new Map<string, PurchaseOrderDto['receipts'][number]>();
    for (const m of received) {
      const key = `${m.createdAt.toISOString()}|${m.createdBy ?? ''}`;
      const r = receipts.get(key) ?? { at: m.createdAt.toISOString(), byName: m.createdBy ? (names.get(m.createdBy) ?? null) : null, lines: [] };
      r.lines.push({ name: m.stockItem.name, unit: m.stockItem.unit, quantity: qty(m.delta), unitCost: m.unitCost ? money(m.unitCost) : null });
      receipts.set(key, r);
    }
    return {
      ...this.summary(p),
      notes: p.notes,
      createdByName: p.createdBy ? (names.get(p.createdBy) ?? null) : null,
      lines: p.lines.map((l) => ({
        id: l.id,
        stockItemId: l.stockItemId,
        name: l.stockItem.name,
        unit: l.stockItem.unit,
        quantityOrdered: qty(l.quantityOrdered),
        quantityReceived: qty(l.quantityReceived),
        unitCost: money(l.unitCost),
        amount: money(round2(l.quantityOrdered.mul(l.unitCost))),
      })),
      receipts: [...receipts.values()],
    };
  }

  async create(actor: AuthContext, body: CreatePurchaseOrderInput): Promise<PurchaseOrderDto> {
    const id = await this.prisma.$transaction(async (tx) => {
      await lockInventory(tx);
      await this.checkSupplier(tx, body.supplierId);
      await this.checkItems(tx, body.lines.map((l) => l.stockItemId));
      const s = await this.settings.getAll(tx);
      const number = await nextInvNumber(tx, 'po', localDate(s.timezone).slice(2, 4));
      const po = await tx.purchaseOrder.create({
        data: {
          id: body.id ?? randomUUID(),
          number,
          supplierId: body.supplierId,
          expectedOn: body.expectedOn ? toDate(body.expectedOn) : null,
          notes: body.notes?.trim() || null,
          total: this.total(body.lines),
          createdBy: actor.userId,
        },
      });
      await this.writeLines(tx, po.id, body.lines);
      await this.audit.record({ actor, action: 'purchase_order.create', entity: 'purchase_orders', entityId: po.id, after: { number, lines: body.lines } }, tx);
      return po.id;
    });
    return this.announce(id);
  }

  async update(actor: AuthContext, id: string, body: UpdatePurchaseOrderInput): Promise<PurchaseOrderDto> {
    await this.prisma.$transaction(async (tx) => {
      const before = await this.lock(tx, id);
      if (before.status !== 'draft') throw new ConflictException('Only a draft can be edited');
      if (body.supplierId) await this.checkSupplier(tx, body.supplierId);
      if (body.lines) {
        await this.checkItems(tx, body.lines.map((l) => l.stockItemId));
        await tx.purchaseOrderLine.deleteMany({ where: { purchaseOrderId: id } });
        await this.writeLines(tx, id, body.lines);
      }
      await tx.purchaseOrder.update({
        where: { id },
        data: {
          ...(body.supplierId ? { supplierId: body.supplierId } : {}),
          ...(body.expectedOn !== undefined ? { expectedOn: body.expectedOn ? toDate(body.expectedOn) : null } : {}),
          ...(body.notes !== undefined ? { notes: body.notes?.trim() || null } : {}),
          ...(body.lines ? { total: this.total(body.lines) } : {}),
          version: { increment: 1 },
        },
      });
      await this.audit.record({ actor, action: 'purchase_order.update', entity: 'purchase_orders', entityId: id, before, after: body }, tx);
    });
    return this.announce(id);
  }

  /** Draft → ordered (sent to the supplier). */
  async place(actor: AuthContext, id: string): Promise<PurchaseOrderDto> {
    await this.prisma.$transaction(async (tx) => {
      const po = await this.lock(tx, id);
      if (po.status !== 'draft') throw new ConflictException(`This order is already ${po.status.replace('_', ' ')}`);
      await tx.purchaseOrder.update({ where: { id }, data: { status: 'ordered', orderedAt: new Date(), version: { increment: 1 } } });
      await this.audit.record({ actor, action: 'purchase_order.order', entity: 'purchase_orders', entityId: id }, tx);
    });
    return this.announce(id);
  }

  /** Books a delivery (all or part) into stock as purchase movements at the price paid. */
  async receive(actor: AuthContext, id: string, body: ReceivePurchaseOrderInput): Promise<PurchaseOrderDto> {
    const fx = new StockEffects();
    await this.prisma.$transaction(async (tx) => {
      const po = await this.lock(tx, id);
      if (po.status === 'draft') throw new ConflictException('Mark the order as ordered before receiving it');
      if (po.status !== 'ordered' && po.status !== 'partially_received') throw new ConflictException(`This order is ${po.status.replace('_', ' ')}`);
      const lines = await tx.purchaseOrderLine.findMany({ where: { purchaseOrderId: id }, include: { stockItem: true } });
      const byId = new Map(lines.map((l) => [l.id, l]));
      if (new Set(body.lines.map((l) => l.lineId)).size !== body.lines.length) throw new BadRequestException('Each line can appear once');
      for (const r of body.lines) if (!byId.has(r.lineId)) throw new BadRequestException('A line is not on this order');
      await this.stock.lockItems(tx, body.lines.map((r) => byId.get(r.lineId)!.stockItemId));
      const at = new Date();
      for (const r of body.lines) {
        const line = byId.get(r.lineId)!;
        const amount = new D(r.quantity);
        const unitCost = r.unitCost !== undefined ? new D(r.unitCost) : line.unitCost;
        await tx.purchaseOrderLine.update({ where: { id: line.id }, data: { quantityReceived: { increment: amount } } });
        await this.stock.move(
          tx,
          { stockItemId: line.stockItemId, kind: 'purchase', delta: amount, unitCost, reason: body.note?.trim() || null, sourcePoId: id, createdBy: actor.userId, at },
          fx,
        );
        line.quantityReceived = line.quantityReceived.add(amount);
      }
      const done = lines.every((l) => l.quantityReceived.gte(l.quantityOrdered));
      await tx.purchaseOrder.update({
        where: { id },
        data: { status: done ? 'received' : 'partially_received', ...(done ? { closedAt: new Date() } : {}), version: { increment: 1 } },
      });
      await this.audit.record({ actor, action: 'purchase_order.receive', entity: 'purchase_orders', entityId: id, after: body }, tx);
    });
    await this.stock.publish(fx);
    return this.announce(id);
  }

  /** Cancels a draft or an order nothing has arrived for. */
  async cancel(actor: AuthContext, id: string, reason: string | null | undefined): Promise<PurchaseOrderDto> {
    await this.prisma.$transaction(async (tx) => {
      const po = await this.lock(tx, id);
      if (po.status === 'partially_received') throw new ConflictException('Part of this order has arrived. Close it instead.');
      if (po.status !== 'draft' && po.status !== 'ordered') throw new ConflictException(`This order is already ${po.status.replace('_', ' ')}`);
      await tx.purchaseOrder.update({ where: { id }, data: { status: 'cancelled', cancelReason: reason?.trim() || null, closedAt: new Date(), version: { increment: 1 } } });
      await this.audit.record({ actor, action: 'purchase_order.cancel', entity: 'purchase_orders', entityId: id, reason: reason ?? null }, tx);
    });
    return this.announce(id);
  }

  /** Part-received order where the rest won't come: mark it done as it stands. */
  async close(actor: AuthContext, id: string, reason: string | null | undefined): Promise<PurchaseOrderDto> {
    await this.prisma.$transaction(async (tx) => {
      const po = await this.lock(tx, id);
      if (po.status !== 'partially_received') throw new ConflictException('Only a part-received order can be closed short');
      await tx.purchaseOrder.update({ where: { id }, data: { status: 'received', cancelReason: reason?.trim() || 'Closed short', closedAt: new Date(), version: { increment: 1 } } });
      await this.audit.record({ actor, action: 'purchase_order.close', entity: 'purchase_orders', entityId: id, reason: reason ?? null }, tx);
    });
    return this.announce(id);
  }

  // ── helpers ──

  private async lock(tx: Tx, id: string) {
    await tx.$queryRaw`SELECT id FROM purchase_orders WHERE id = ${id}::uuid FOR UPDATE`;
    const po = await tx.purchaseOrder.findUnique({ where: { id } });
    if (!po) throw new NotFoundException('Purchase order not found');
    return po;
  }

  private async announce(id: string) {
    const dto = await this.get(id);
    this.realtime.emit({ roles: [...STOCK_AUDIENCE] }, EVENTS.purchaseOrderUpdated, { id, number: dto.number, status: dto.status }, id);
    return dto;
  }

  private total(lines: { quantity: number; unitCost: number }[]) {
    return round2(lines.reduce((s, l) => s.add(new D(l.quantity).mul(l.unitCost)), new D(0)));
  }

  private async writeLines(tx: Tx, purchaseOrderId: string, lines: CreatePurchaseOrderInput['lines']) {
    if (new Set(lines.map((l) => l.stockItemId)).size !== lines.length) throw new BadRequestException('Each stock item can appear once on an order');
    let n = 0;
    for (const l of lines)
      await tx.purchaseOrderLine.create({
        data: {
          id: randomUUID(),
          purchaseOrderId,
          stockItemId: l.stockItemId,
          quantityOrdered: new D(l.quantity),
          unitCost: new D(l.unitCost),
          createdAt: new Date(Date.now() + n++), // keep the entered order
        },
      });
  }

  private async checkSupplier(tx: Tx, id: string) {
    const s = await tx.supplier.findUnique({ where: { id } });
    if (!s) throw new NotFoundException('Supplier not found');
    if (s.archivedAt) throw new ConflictException('That supplier is archived');
  }

  private async checkItems(tx: Tx, ids: string[]) {
    const items = await tx.stockItem.findMany({ where: { id: { in: ids } } });
    if (items.length !== new Set(ids).size) throw new NotFoundException('A stock item on the order was not found');
    const archived = items.find((i) => i.archivedAt);
    if (archived) throw new ConflictException(`${archived.name} is archived`);
  }

  private summary(p: PoFull): PurchaseOrderSummaryDto {
    return {
      id: p.id,
      number: p.number,
      supplierId: p.supplierId,
      supplierName: p.supplier.name,
      status: p.status as PoStatus,
      expectedOn: optDate(p.expectedOn),
      total: money(p.total ?? new D(0)),
      lineCount: p.lines.length,
      createdAt: p.createdAt.toISOString(),
      orderedAt: iso(p.orderedAt),
    };
  }
}
