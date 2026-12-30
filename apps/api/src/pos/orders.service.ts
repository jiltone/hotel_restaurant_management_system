import { BadRequestException, ConflictException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import type { Prisma } from '@prisma/client';
import {
  ACTIVE_ORDER_STATUSES,
  can,
  EVENTS,
  localDate,
  type CreateOrderInput,
  type InHouseGuestDto,
  type KotDto,
  type KotListQuery,
  type KotStatus,
  type OrderDto,
  type OrderLineInput,
  type OrderListQuery,
  type OrderStatus,
  type OrderSummaryDto,
  type UpdateOrderInput,
} from '@tev/shared';
import { AuditService } from '../audit/audit.service';
import type { AuthContext } from '../common/auth-context';
import { PrismaService } from '../common/prisma.service';
import { RealtimeService } from '../realtime/realtime.service';
import { SettingsService } from '../settings/settings.service';
import { StockEffects, StockService } from '../inventory/stock.service';
import { D, fromDate, money, requireManager, toDate, type Tx } from '../pms/pms.util';
import {
  billedQty,
  DEFAULT_STATION,
  FLOOR,
  kotInclude,
  lockPos,
  orderInclude,
  POS_ALL,
  toKotDto,
  toOrderDto,
  toOrderSummary,
  userNames,
  type OrderFull,
} from './pos.util';

const KOT_RANK: Record<KotStatus, number> = { new: 0, preparing: 1, ready: 2, served: 3, cancelled: 9 };

@Injectable()
export class OrdersService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly realtime: RealtimeService,
    private readonly settings: SettingsService,
    private readonly stock: StockService,
  ) {}

  async businessDate(tx: Tx | PrismaService = this.prisma) {
    return localDate((await this.settings.getAll(tx)).timezone);
  }

  async load(tx: Tx | PrismaService, id: string): Promise<OrderFull> {
    const o = await tx.order.findUnique({ where: { id }, include: orderInclude });
    if (!o) throw new NotFoundException('Order not found');
    return o;
  }

  async dto(tx: Tx | PrismaService, id: string): Promise<OrderDto> {
    const o = await this.load(tx, id);
    return toOrderDto(o, await userNames(tx, [o.waiterId]));
  }

  get(id: string) {
    return this.dto(this.prisma, id);
  }

  /** Tell the floor (and, for kitchen changes, the kitchen) that an order changed. */
  announce(type: 'created' | 'updated', o: OrderDto) {
    this.realtime.emit({ roles: [...FLOOR] }, type === 'created' ? EVENTS.orderCreated : EVENTS.orderUpdated, o, o.id);
  }

  async kotDto(tx: Tx | PrismaService, id: string): Promise<KotDto> {
    const k = await tx.kot.findUniqueOrThrow({ where: { id }, include: kotInclude });
    return toKotDto(k, await userNames(tx, [k.order.waiterId]));
  }

  // ── Reads ──

  async list(q: OrderListQuery): Promise<OrderSummaryDto[]> {
    const where: Prisma.OrderWhereInput = {};
    if (q.status === 'active') where.status = { in: ACTIVE_ORDER_STATUSES };
    else {
      if (q.status !== 'all') where.status = q.status;
      where.businessDate = toDate(q.date ?? (await this.businessDate()));
    }
    if (q.date && q.status === 'active') where.businessDate = toDate(q.date);
    if (q.tableId) where.tableId = q.tableId;
    const orders = await this.prisma.order.findMany({ where, include: orderInclude, orderBy: [{ businessDate: 'desc' }, { number: 'desc' }], take: 300 });
    const names = await userNames(this.prisma, orders.map((o) => o.waiterId));
    return orders.map((o) => toOrderSummary(o, names));
  }

  async inHouse(): Promise<InHouseGuestDto[]> {
    const rs = await this.prisma.reservation.findMany({
      where: { status: 'checked_in' },
      include: { primaryGuest: true, rooms: { include: { room: true, roomType: true } } },
      orderBy: { arrival: 'asc' },
    });
    return rs
      .map((r) => ({
        reservationId: r.id,
        code: r.code,
        guestName: r.primaryGuest.fullName,
        rooms: r.rooms.map((rr) => (rr.room ? rr.room.number : rr.roomType.name)),
        departure: fromDate(r.departure),
      }))
      .sort((a, b) => (a.rooms[0] ?? '').localeCompare(b.rooms[0] ?? '', undefined, { numeric: true }));
  }

  // ── Order lifecycle ──

  private async checkReservation(tx: Tx, reservationId: string | null | undefined) {
    if (!reservationId) return;
    const r = await tx.reservation.findUnique({ where: { id: reservationId } });
    if (!r) throw new BadRequestException('Reservation not found');
    if (r.status !== 'checked_in') throw new BadRequestException(`${r.code} is not checked in`);
  }

  private async checkTable(tx: Tx, tableId: string) {
    const t = await tx.diningTable.findUnique({ where: { id: tableId } });
    if (!t || t.archivedAt) throw new BadRequestException('Table not found');
    return t;
  }

  private active(o: OrderFull) {
    if (!ACTIVE_ORDER_STATUSES.includes(o.status as OrderStatus)) throw new ConflictException(`Order #${o.number} is ${o.status}`);
  }

  async create(actor: AuthContext, body: CreateOrderInput): Promise<OrderDto> {
    const dto = await this.prisma.$transaction(async (tx) => {
      await lockPos(tx);
      if (body.tableId) await this.checkTable(tx, body.tableId);
      await this.checkReservation(tx, body.reservationId);
      const businessDate = await this.businessDate(tx);
      const last = await tx.order.findFirst({ where: { businessDate: toDate(businessDate) }, orderBy: { number: 'desc' }, select: { number: true } });
      const order = await tx.order.create({
        data: {
          id: body.id ?? randomUUID(),
          number: (last?.number ?? 0) + 1,
          businessDate: toDate(businessDate),
          type: body.type,
          tableId: body.type === 'dine_in' ? (body.tableId ?? null) : null,
          reservationId: body.reservationId ?? null,
          covers: body.covers ?? null,
          notes: body.notes ?? null,
          waiterId: actor.userId,
        },
      });
      await this.addLines(tx, order.id, body.items);
      const dto = await this.dto(tx, order.id);
      await this.audit.record({ actor, action: 'order.create', entity: 'orders', entityId: order.id, after: dto }, tx);
      return dto;
    });
    this.announce('created', dto);
    return dto;
  }

  async update(actor: AuthContext, id: string, body: UpdateOrderInput): Promise<OrderDto> {
    const dto = await this.prisma.$transaction(async (tx) => {
      const o = await this.load(tx, id);
      this.active(o);
      if (body.reservationId !== undefined) {
        await this.checkReservation(tx, body.reservationId);
        if (o.type === 'room_service' && !body.reservationId) throw new BadRequestException('Room service needs a guest');
      }
      await tx.order.update({
        where: { id },
        data: {
          ...(body.covers !== undefined ? { covers: body.covers } : {}),
          ...(body.notes !== undefined ? { notes: body.notes } : {}),
          ...(body.reservationId !== undefined ? { reservationId: body.reservationId } : {}),
          version: { increment: 1 },
        },
      });
      await this.audit.record({ actor, action: 'order.update', entity: 'orders', entityId: id, before: { covers: o.covers, notes: o.notes, reservationId: o.reservationId }, after: body }, tx);
      return this.dto(tx, id);
    });
    this.announce('updated', dto);
    return dto;
  }

  async addItems(actor: AuthContext, id: string, lines: OrderLineInput[]): Promise<OrderDto> {
    const dto = await this.prisma.$transaction(async (tx) => {
      const o = await this.load(tx, id);
      this.active(o);
      const created = await this.addLines(tx, id, lines);
      await this.refreshStatus(tx, id);
      await this.audit.record({ actor, action: 'order.add_items', entity: 'orders', entityId: id, after: created }, tx);
      return this.dto(tx, id);
    });
    this.announce('updated', dto);
    return dto;
  }

  private async addLines(tx: Tx, orderId: string, lines: OrderLineInput[]) {
    if (!lines.length) return [];
    const menuItems = await tx.menuItem.findMany({
      where: { id: { in: [...new Set(lines.map((l) => l.menuItemId))] } },
      include: { modifiers: true, category: true },
    });
    const rows: Prisma.OrderItemCreateManyInput[] = [];
    const base = Date.now();
    lines.forEach((line, n) => {
      const m = menuItems.find((x) => x.id === line.menuItemId);
      if (!m || m.archivedAt || m.category.archivedAt) throw new BadRequestException('That menu item no longer exists');
      if (!m.isAvailable) throw new ConflictException(`${m.name} is sold out`);
      const mods = line.modifierIds.map((mid) => {
        const mod = m.modifiers.find((x) => x.id === mid);
        if (!mod) throw new BadRequestException(`Unknown option for ${m.name}`);
        return mod;
      });
      const unit = mods.reduce((s, mod) => s.add(mod.priceDelta), new D(m.price));
      if (unit.isNegative()) throw new BadRequestException(`Options make ${m.name} cost less than zero`);
      rows.push({
        id: line.id ?? randomUUID(),
        orderId,
        menuItemId: m.id,
        nameSnapshot: m.name,
        unitPrice: unit,
        quantity: line.quantity,
        modifiers: mods.map((mod) => ({ id: mod.id, name: mod.name, priceDelta: money(mod.priceDelta) })),
        notes: line.notes?.trim() || null,
        // Keep the order the lines were entered in.
        createdAt: new Date(base + n),
      });
    });
    await tx.orderItem.createMany({ data: rows });
    return rows;
  }

  /**
   * open   – nothing sent yet / new lines waiting
   * sent   – in the kitchen
   * served – every ticket served
   * billed – every live line is on paid / posted bills
   */
  async refreshStatus(tx: Tx, orderId: string) {
    const o = await this.load(tx, orderId);
    if (o.status === 'void') return o.status;
    const live = o.items.filter((i) => !i.voidedAt);
    const kots = o.kots.filter((k) => k.status !== 'cancelled');
    const unsent = live.some((i) => !i.kotId);
    const fullyClosed =
      live.length > 0 &&
      live.every((i) => billedQty(i) >= i.quantity) &&
      live.every((i) => i.billLines.filter((l) => l.bill.status !== 'void').every((l) => l.bill.status === 'paid' || l.bill.status === 'posted_to_room'));
    let status: OrderStatus;
    if (fullyClosed && !unsent) status = 'billed';
    else if (!kots.length) status = 'open';
    else if (!unsent && kots.every((k) => k.status === 'served')) status = 'served';
    else status = 'sent';
    if (status !== o.status) await tx.order.update({ where: { id: orderId }, data: { status, version: { increment: 1 } } });
    return status;
  }

  async voidItem(actor: AuthContext, orderId: string, itemId: string, reason: string | undefined) {
    let kotChanged: string | null = null;
    const fx = new StockEffects();
    const dto = await this.prisma.$transaction(async (tx) => {
      const o = await this.load(tx, orderId);
      this.active(o);
      const item = o.items.find((i) => i.id === itemId);
      if (!item) throw new NotFoundException('Line not found');
      if (item.voidedAt) throw new ConflictException('This line is already void');
      if (billedQty(item) > 0) throw new ConflictException('This line is on a bill. Void the bill first.');
      const sent = !!item.kotId;
      if (sent) {
        requireManager(actor, 'void an item that was sent to the kitchen');
        if (!reason || reason.trim().length < 3) throw new BadRequestException('Give a reason for voiding a sent item');
      }
      const why = reason?.trim() || 'Removed before sending';
      await tx.orderItem.update({ where: { id: itemId }, data: { voidedAt: new Date(), voidReason: why } });
      if (item.stockDeductedAt) await this.stock.wasteVoidedLines(tx, [itemId], actor.userId, why, fx);
      if (item.kotId) {
        const left = await tx.orderItem.count({ where: { kotId: item.kotId, voidedAt: null } });
        if (!left) await tx.kot.update({ where: { id: item.kotId }, data: { status: 'cancelled' } });
        kotChanged = item.kotId;
      }
      await this.refreshStatus(tx, orderId);
      await this.audit.record(
        { actor, action: sent ? 'order_item.void' : 'order_item.remove', entity: 'order_items', entityId: itemId, before: item, reason: why },
        tx,
      );
      return this.dto(tx, orderId);
    });
    await this.stock.publish(fx);
    this.announce('updated', dto);
    if (kotChanged) this.realtime.emit({ roles: [...POS_ALL] }, EVENTS.kotStatusChanged, await this.kotDto(this.prisma, kotChanged), kotChanged);
    return dto;
  }

  /** Creates one ticket per kitchen station for every line not yet sent. */
  async send(actor: AuthContext, orderId: string): Promise<{ order: OrderDto; kots: KotDto[] }> {
    const result = await this.prisma.$transaction(async (tx) => {
      const o = await this.load(tx, orderId);
      this.active(o);
      const unsent = o.items.filter((i) => !i.voidedAt && !i.kotId);
      if (!unsent.length) throw new ConflictException('Nothing new to send');
      const byStation = new Map<string, string[]>();
      for (const i of unsent) {
        const station = i.menuItem.category.kitchenStation ?? DEFAULT_STATION;
        byStation.set(station, [...(byStation.get(station) ?? []), i.id]);
      }
      const kotIds: string[] = [];
      for (const [station, ids] of byStation) {
        const kot = await tx.kot.create({ data: { id: randomUUID(), orderId, station } });
        await tx.orderItem.updateMany({ where: { id: { in: ids } }, data: { kotId: kot.id } });
        kotIds.push(kot.id);
      }
      await this.refreshStatus(tx, orderId);
      await this.audit.record({ actor, action: 'order.send', entity: 'orders', entityId: orderId, after: { kots: kotIds } }, tx);
      const kots = await Promise.all(kotIds.map((id) => this.kotDto(tx, id)));
      return { order: await this.dto(tx, orderId), kots };
    });
    this.announce('updated', result.order);
    for (const k of result.kots) this.realtime.emit({ roles: [...POS_ALL] }, EVENTS.kotCreated, k, k.id);
    return result;
  }

  async transfer(actor: AuthContext, orderId: string, tableId: string): Promise<OrderDto> {
    const dto = await this.prisma.$transaction(async (tx) => {
      const o = await this.load(tx, orderId);
      this.active(o);
      if (o.tableId === tableId) throw new BadRequestException('The order is already on that table');
      const t = await this.checkTable(tx, tableId);
      await tx.order.update({ where: { id: orderId }, data: { tableId, type: 'dine_in', version: { increment: 1 } } });
      await this.audit.record({ actor, action: 'order.transfer', entity: 'orders', entityId: orderId, before: { tableId: o.tableId }, after: { tableId, label: t.label } }, tx);
      return this.dto(tx, orderId);
    });
    this.announce('updated', dto);
    return dto;
  }

  /** Cancels a whole order. Needs a manager once anything has gone to the kitchen. */
  async voidOrder(actor: AuthContext, orderId: string, reason: string | undefined) {
    const cancelled: string[] = [];
    const fx = new StockEffects();
    const dto = await this.prisma.$transaction(async (tx) => {
      const o = await this.load(tx, orderId);
      this.active(o);
      const live = o.items.filter((i) => !i.voidedAt);
      if (live.some((i) => billedQty(i) > 0)) throw new ConflictException('This order has a bill. Void the bill first.');
      if (live.some((i) => i.kotId)) {
        requireManager(actor, 'cancel an order that was sent to the kitchen');
        if (!reason || reason.trim().length < 3) throw new BadRequestException('Give a reason');
      }
      const why = reason?.trim() || 'Order cancelled';
      const now = new Date();
      await tx.orderItem.updateMany({ where: { orderId, voidedAt: null }, data: { voidedAt: now, voidReason: why } });
      const cooked = live.filter((i) => i.stockDeductedAt).map((i) => i.id);
      await this.stock.wasteVoidedLines(tx, cooked, actor.userId, why, fx);
      for (const k of o.kots.filter((k) => k.status !== 'served' && k.status !== 'cancelled')) {
        await tx.kot.update({ where: { id: k.id }, data: { status: 'cancelled' } });
        cancelled.push(k.id);
      }
      await tx.order.update({ where: { id: orderId }, data: { status: 'void', version: { increment: 1 } } });
      await this.audit.record({ actor, action: 'order.void', entity: 'orders', entityId: orderId, before: { status: o.status }, reason: why }, tx);
      return this.dto(tx, orderId);
    });
    await this.stock.publish(fx);
    this.announce('updated', dto);
    for (const id of cancelled) this.realtime.emit({ roles: [...POS_ALL] }, EVENTS.kotStatusChanged, await this.kotDto(this.prisma, id), id);
    return dto;
  }

  // ── Kitchen tickets ──

  async kots(q: KotListQuery): Promise<KotDto[]> {
    const statuses = (q.status ?? 'new,preparing,ready').split(',').map((s) => s.trim()).filter(Boolean) as KotStatus[];
    const where: Prisma.KotWhereInput = { status: { in: statuses } };
    if (q.station) where.station = q.station;
    // Served tickets: only today's, newest first, so the "done" list stays short.
    if (statuses.includes('served')) where.createdAt = { gte: new Date(Date.now() - 24 * 3600_000) };
    const kots = await this.prisma.kot.findMany({ where, include: kotInclude, orderBy: { createdAt: 'asc' }, take: 300 });
    const names = await userNames(this.prisma, kots.map((k) => k.order.waiterId));
    return kots.map((k) => toKotDto(k, names));
  }

  async setKotStatus(actor: AuthContext, id: string, status: 'preparing' | 'ready' | 'served'): Promise<KotDto> {
    // The kitchen moves tickets along; the floor may also mark food served.
    const allowed = can(actor.role, 'kots', 'write') || (status === 'served' && can(actor.role, 'orders', 'write'));
    if (!allowed) throw new ForbiddenException('You cannot change ticket status');
    const fx = new StockEffects();
    const dto = await this.prisma.$transaction(async (tx) => {
      const k = await tx.kot.findUnique({ where: { id } });
      if (!k) throw new NotFoundException('Ticket not found');
      if (k.status === 'cancelled') throw new ConflictException('This ticket was cancelled');
      if (KOT_RANK[status] <= KOT_RANK[k.status as KotStatus]) throw new ConflictException(`Ticket is already ${k.status}`);
      await tx.kot.update({ where: { id }, data: { status, ...(status === 'ready' || (status === 'served' && !k.readyAt) ? { readyAt: new Date() } : {}) } });
      // Spec §3.5: recipe stock leaves when cooking starts (or at the first later step if Start was skipped).
      await this.stock.consumeForKot(tx, id, actor.userId, fx);
      await this.audit.record({ actor, action: 'kot.status', entity: 'kots', entityId: id, before: { status: k.status }, after: { status } }, tx);
      await this.refreshStatus(tx, k.orderId);
      return this.kotDto(tx, id);
    });
    await this.stock.publish(fx);
    this.realtime.emit({ roles: [...POS_ALL] }, EVENTS.kotStatusChanged, dto, id);
    this.announce('updated', await this.dto(this.prisma, dto.orderId));
    return dto;
  }

  /** Records that a ticket was printed (first print or a reprint) and returns it for printing. */
  async printed(actor: AuthContext, id: string): Promise<KotDto> {
    return this.prisma.$transaction(async (tx) => {
      const k = await tx.kot.findUnique({ where: { id } });
      if (!k) throw new NotFoundException('Ticket not found');
      await tx.kot.update({ where: { id }, data: { printedAt: new Date() } });
      if (k.printedAt) await this.audit.record({ actor, action: 'kot.reprint', entity: 'kots', entityId: id }, tx);
      return this.kotDto(tx, id);
    });
  }
}
