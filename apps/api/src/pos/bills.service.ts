import { BadRequestException, ConflictException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import type { Prisma } from '@prisma/client';
import {
  EVENTS,
  formatDate,
  formatMoney,
  localTime,
  ORDER_TYPE_LABELS,
  PAYMENT_METHOD_LABELS,
  type BillDto,
  type BillListQuery,
  type BillStatus,
  type BillSummaryDto,
  type CreateBillInput,
  type CreatePaymentInput,
  type OrderType,
  type ReceiptDto,
  type Settings,
} from '@tev/shared';
import { AuditService } from '../audit/audit.service';
import type { AuthContext } from '../common/auth-context';
import { PrismaService } from '../common/prisma.service';
import { RealtimeService } from '../realtime/realtime.service';
import { SettingsService } from '../settings/settings.service';
import { D, fromDate, iso, isManager, money, paymentLkr, requireManager, round2, toDate, toPaymentDto, type Dec, type Tx } from '../pms/pms.util';
import { OrdersService } from './orders.service';
import { billedQty, FLOOR, lockPos, modifiersOf, orderInclude, userNames } from './pos.util';

const billInclude = {
  lines: {
    include: { orderItem: { include: { menuItem: true, order: { include: { table: true } } } } },
  },
  payments: { orderBy: { receivedAt: 'asc' } },
  folio: { include: { reservation: { include: { primaryGuest: true } } } },
} satisfies Prisma.BillInclude;
type BillFull = Prisma.BillGetPayload<{ include: typeof billInclude }>;

interface PricedLine {
  amount: Dec;
  taxInclusive: boolean;
}

/**
 * Service charge on the (discounted) food & drink, SSCL on that plus service charge,
 * VAT on all three — the same order the night audit uses for rooms. Items marked
 * tax-inclusive (or every item, when prices_tax_inclusive is on) add nothing.
 */
export function priceBill(lines: PricedLine[], discount: Dec, s: Settings) {
  const subtotal = lines.reduce((t, l) => t.add(l.amount), new D(0));
  if (discount.gt(subtotal)) throw new BadRequestException('Discount is more than the bill');
  const taxable = s.prices_tax_inclusive ? new D(0) : lines.filter((l) => !l.taxInclusive).reduce((t, l) => t.add(l.amount), new D(0));
  const share = subtotal.isZero() ? new D(0) : taxable.mul(new D(1).sub(discount.div(subtotal)));
  const pct = (n: number) => new D(n).div(100);
  const serviceCharge = round2(share.mul(pct(s.service_charge_pct)));
  const sscl = round2(share.add(serviceCharge).mul(pct(s.sscl_pct)));
  const vat = round2(share.add(serviceCharge).add(sscl).mul(pct(s.vat_pct)));
  const total = round2(subtotal.sub(discount).add(serviceCharge).add(sscl).add(vat));
  return { subtotal: round2(subtotal), discount: round2(discount), serviceCharge, sscl, vat, total };
}

@Injectable()
export class BillsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly realtime: RealtimeService,
    private readonly settings: SettingsService,
    private readonly orders: OrdersService,
  ) {}

  private async load(tx: Tx | PrismaService, id: string): Promise<BillFull> {
    const b = await tx.bill.findUnique({ where: { id }, include: billInclude });
    if (!b) throw new NotFoundException('Bill not found');
    return b;
  }

  private paid(b: Pick<BillFull, 'payments'>) {
    return b.payments.reduce((s, p) => s.add(paymentLkr(p)), new D(0));
  }

  async get(id: string, tx: Tx | PrismaService = this.prisma): Promise<BillDto> {
    const b = await this.load(tx, id);
    const names = await userNames(tx, [b.createdBy]);
    const paid = this.paid(b);
    const taxes = (b.taxes ?? {}) as { sscl?: string; vat?: string };
    const orders = new Map<string, BillDto['orders'][number]>();
    for (const l of b.lines) {
      const o = l.orderItem.order;
      orders.set(o.id, { id: o.id, number: o.number, type: o.type as OrderType, tableLabel: o.table?.label ?? null });
    }
    const r = b.folio?.reservation;
    return {
      id: b.id,
      number: b.number,
      businessDate: fromDate(b.businessDate),
      status: b.status as BillStatus,
      subtotal: money(b.subtotal),
      discount: money(b.discount),
      discountReason: b.discountReason,
      serviceCharge: money(b.serviceCharge),
      taxes: { sscl: taxes.sscl ?? '0.00', vat: taxes.vat ?? '0.00' },
      total: money(b.total),
      paid: money(paid),
      due: money(b.status === 'void' || b.status === 'posted_to_room' ? new D(0) : b.total.sub(paid)),
      lines: [...b.lines]
        .sort((x, y) => x.orderItem.order.number - y.orderItem.order.number || x.orderItem.createdAt.getTime() - y.orderItem.createdAt.getTime())
        .map((l) => ({
          orderItemId: l.orderItemId,
          orderId: l.orderItem.orderId,
          orderNumber: l.orderItem.order.number,
          name: l.orderItem.nameSnapshot,
          modifiers: modifiersOf(l.orderItem.modifiers).map((m) => m.name),
          quantity: l.quantity,
          unitPrice: money(l.orderItem.unitPrice),
          amount: money(l.orderItem.unitPrice.mul(l.quantity)),
        })),
      payments: b.payments.map(toPaymentDto),
      orders: [...orders.values()].sort((x, y) => x.number - y.number),
      postedTo: b.folio ? { folioId: b.folio.id, reservationId: r?.id ?? null, code: r?.code ?? null, guestName: r?.primaryGuest.fullName ?? null } : null,
      createdBy: b.createdBy ? (names.get(b.createdBy) ?? null) : null,
      createdAt: b.createdAt.toISOString(),
      closedAt: iso(b.closedAt),
      voidReason: b.voidReason,
    };
  }

  async list(q: BillListQuery): Promise<BillSummaryDto[]> {
    const date = q.date ?? (await this.orders.businessDate());
    const bills = await this.prisma.bill.findMany({
      where: { businessDate: toDate(date), ...(q.status !== 'all' ? { status: q.status } : {}) },
      include: billInclude,
      orderBy: { number: 'desc' },
    });
    return bills.map((b) => {
      const tables = new Set<string>();
      const numbers = new Set<number>();
      for (const l of b.lines) {
        if (l.orderItem.order.table) tables.add(l.orderItem.order.table.label);
        else tables.add(ORDER_TYPE_LABELS[l.orderItem.order.type as OrderType]);
        numbers.add(l.orderItem.order.number);
      }
      const due = b.status === 'open' ? b.total.sub(this.paid(b)) : new D(0);
      return {
        id: b.id,
        number: b.number,
        businessDate: fromDate(b.businessDate),
        status: b.status as BillStatus,
        total: money(b.total),
        due: money(due),
        tables: [...tables],
        orderNumbers: [...numbers].sort((x, y) => x - y),
        createdAt: b.createdAt.toISOString(),
      };
    });
  }

  private changed(dto: BillDto, type: 'updated' | 'paid' | 'posted' = 'updated') {
    const event = type === 'paid' ? EVENTS.billPaid : type === 'posted' ? EVENTS.billPostedToRoom : EVENTS.billUpdated;
    this.realtime.emit({ roles: [...FLOOR] }, event, { id: dto.id, number: dto.number, status: dto.status, orderIds: dto.orders.map((o) => o.id) }, dto.id);
  }

  private async afterChange(tx: Tx, b: Pick<BillFull, 'lines'>) {
    for (const orderId of new Set(b.lines.map((l) => l.orderItem.orderId))) await this.orders.refreshStatus(tx, orderId);
  }

  private checkDiscount(actor: AuthContext, discount: Dec, subtotal: Dec, s: Settings) {
    if (discount.isZero() || subtotal.isZero()) return;
    const pct = discount.div(subtotal).mul(100);
    if (pct.gt(s.discount_limit_pct) && !isManager(actor))
      throw new ForbiddenException(`Discounts over ${s.discount_limit_pct}% need an owner or manager`);
  }

  // ── Create (whole order, merge several orders, or split by quantities) ──

  async create(actor: AuthContext, body: CreateBillInput): Promise<BillDto> {
    const dto = await this.prisma.$transaction(async (tx) => {
      await lockPos(tx);
      const s = await this.settings.getAll(tx);
      const wanted = new Map<string, number>();
      const orderIds = new Set(body.orderIds ?? []);
      const lineItemIds = (body.lines ?? []).map((l) => l.orderItemId);
      if (lineItemIds.length) {
        const owners = await tx.orderItem.findMany({ where: { id: { in: lineItemIds } }, select: { orderId: true } });
        if (owners.length !== new Set(lineItemIds).size) throw new BadRequestException('Some lines were not found');
        for (const o of owners) orderIds.add(o.orderId);
      }
      const orders = await tx.order.findMany({ where: { id: { in: [...orderIds] } }, include: orderInclude });
      if (orders.length !== orderIds.size) throw new BadRequestException('Order not found');
      const items = new Map(orders.flatMap((o) => o.items.map((i) => [i.id, { item: i, order: o }] as const)));
      for (const o of orders) if (o.status === 'void') throw new ConflictException(`Order #${o.number} is void`);

      // Whole orders: everything still unbilled.
      for (const id of body.orderIds ?? []) {
        const o = orders.find((x) => x.id === id)!;
        for (const i of o.items) if (!i.voidedAt) wanted.set(i.id, (wanted.get(i.id) ?? 0) + i.quantity - billedQty(i));
      }
      // Explicit quantities (split).
      for (const l of body.lines ?? []) wanted.set(l.orderItemId, (wanted.get(l.orderItemId) ?? 0) + l.quantity);

      const lines: { orderItemId: string; quantity: number; amount: Dec; taxInclusive: boolean }[] = [];
      for (const [id, qty] of wanted) {
        if (qty <= 0) continue;
        const { item } = items.get(id)!;
        if (item.voidedAt) throw new ConflictException(`${item.nameSnapshot} is void`);
        const left = item.quantity - billedQty(item);
        if (qty > left) throw new ConflictException(`Only ${left} × ${item.nameSnapshot} left to bill`);
        lines.push({ orderItemId: id, quantity: qty, amount: item.unitPrice.mul(qty), taxInclusive: item.menuItem.taxInclusive });
      }
      if (!lines.length) throw new ConflictException('Nothing left to bill on this order');

      const discount = new D(body.discount ?? 0);
      const p = priceBill(lines, discount, s);
      this.checkDiscount(actor, p.discount, p.subtotal, s);

      const businessDate = await this.orders.businessDate(tx);
      const prefix = `RB-${businessDate.slice(2, 4)}-`;
      const last = await tx.bill.findFirst({ where: { number: { startsWith: prefix } }, orderBy: { number: 'desc' }, select: { number: true } });
      const number = `${prefix}${String(last ? Number(last.number.slice(prefix.length)) + 1 : 1).padStart(4, '0')}`;

      const bill = await tx.bill.create({
        data: {
          id: body.id ?? randomUUID(),
          number,
          businessDate: toDate(businessDate),
          subtotal: p.subtotal,
          discount: p.discount,
          discountReason: p.discount.isZero() ? null : (body.discountReason?.trim() ?? null),
          serviceCharge: p.serviceCharge,
          taxes: { sscl: money(p.sscl), vat: money(p.vat) },
          total: p.total,
          createdBy: actor.userId,
          lines: { create: lines.map((l) => ({ orderItemId: l.orderItemId, quantity: l.quantity })) },
        },
      });
      const dto = await this.get(bill.id, tx);
      await this.audit.record({ actor, action: 'bill.create', entity: 'bills', entityId: bill.id, after: dto }, tx);
      return dto;
    });
    this.changed(dto);
    return dto;
  }

  private open(b: BillFull) {
    if (b.status !== 'open') throw new ConflictException(`Bill ${b.number} is ${b.status.replace(/_/g, ' ')}`);
  }

  async updateDiscount(actor: AuthContext, id: string, discount: number, reason: string | null | undefined): Promise<BillDto> {
    const dto = await this.prisma.$transaction(async (tx) => {
      const b = await this.load(tx, id);
      this.open(b);
      if (b.payments.length) throw new ConflictException('Payments have been taken on this bill; void it and bill again');
      const s = await this.settings.getAll(tx);
      const p = priceBill(
        b.lines.map((l) => ({ amount: l.orderItem.unitPrice.mul(l.quantity), taxInclusive: l.orderItem.menuItem.taxInclusive })),
        new D(discount),
        s,
      );
      this.checkDiscount(actor, p.discount, p.subtotal, s);
      await tx.bill.update({
        where: { id },
        data: {
          discount: p.discount,
          discountReason: p.discount.isZero() ? null : (reason?.trim() ?? null),
          serviceCharge: p.serviceCharge,
          taxes: { sscl: money(p.sscl), vat: money(p.vat) },
          total: p.total,
        },
      });
      await this.audit.record(
        { actor, action: 'bill.discount', entity: 'bills', entityId: id, before: { discount: money(b.discount), total: money(b.total) }, after: { discount: money(p.discount), total: money(p.total) }, reason: reason ?? null },
        tx,
      );
      return this.get(id, tx);
    });
    this.changed(dto);
    return dto;
  }

  async addPayment(actor: AuthContext, id: string, body: CreatePaymentInput): Promise<BillDto> {
    const refund = body.amount < 0;
    if (refund) requireManager(actor, 'record a refund');
    const dto = await this.prisma.$transaction(async (tx) => {
      const b = await this.load(tx, id);
      if (!(b.status === 'open' || (refund && b.status === 'paid'))) this.open(b);
      const amount = new D(body.amount);
      const fx = body.currency === 'LKR' ? null : new D(body.fxRate!);
      const lkr = paymentLkr({ amount, fxRate: fx });
      const paid = this.paid(b);
      const due = b.total.sub(paid);
      if (!refund && lkr.gt(due.add(0.005))) throw new BadRequestException(`Only ${formatMoney(money(due))} is due. Give change instead of over-paying.`);
      if (refund && lkr.abs().gt(paid)) throw new BadRequestException('Refund is more than was paid');
      const payment = await tx.payment.create({
        data: { id: body.id ?? randomUUID(), billId: id, method: body.method, amount, currency: body.currency, fxRate: fx, reference: body.reference ?? null, receivedBy: actor.userId },
      });
      const nowDue = due.sub(lkr);
      const status = nowDue.lte(0) ? 'paid' : 'open';
      if (status !== b.status) await tx.bill.update({ where: { id }, data: { status, closedAt: status === 'paid' ? new Date() : null } });
      await this.audit.record({ actor, action: refund ? 'payment.refund' : 'payment.create', entity: 'payments', entityId: payment.id, after: payment }, tx);
      await this.afterChange(tx, b);
      return this.get(id, tx);
    });
    this.changed(dto, dto.status === 'paid' ? 'paid' : 'updated');
    return dto;
  }

  /** Charges what is still due to a checked-in guest's folio. */
  async postToRoom(actor: AuthContext, id: string, reservationId: string): Promise<BillDto> {
    let folioId = '';
    const dto = await this.prisma.$transaction(async (tx) => {
      const b = await this.load(tx, id);
      this.open(b);
      const r = await tx.reservation.findUnique({ where: { id: reservationId }, include: { folio: true, rooms: { include: { room: true } } } });
      if (!r) throw new BadRequestException('Reservation not found');
      if (r.status !== 'checked_in') throw new ConflictException(`${r.code} is not checked in`);
      if (!r.folio || r.folio.status === 'void') throw new ConflictException(`${r.code} has no open folio`);
      const due = b.total.sub(this.paid(b));
      if (due.lte(0)) throw new ConflictException('Nothing is due on this bill');
      const businessDate = await this.orders.businessDate(tx);
      const where = [...new Set(b.lines.map((l) => l.orderItem.order.table?.label ?? ORDER_TYPE_LABELS[l.orderItem.order.type as OrderType]))].join(', ');
      await tx.folioCharge.create({
        data: {
          id: randomUUID(),
          folioId: r.folio.id,
          kind: 'restaurant',
          description: `Restaurant bill ${b.number} (${where})`,
          quantity: new D(1),
          unitPrice: due,
          amount: due,
          sourceOrderId: b.lines[0]?.orderItem.orderId ?? null,
          sourceKey: `bill:${b.id}`,
          serviceDate: toDate(businessDate),
          createdBy: actor.userId,
        },
      });
      await tx.bill.update({ where: { id }, data: { status: 'posted_to_room', folioId: r.folio.id, closedAt: new Date() } });
      await this.audit.record({ actor, action: 'bill.post_to_room', entity: 'bills', entityId: id, after: { reservation: r.code, amount: money(due) } }, tx);
      await this.afterChange(tx, b);
      folioId = r.folio.id;
      return this.get(id, tx);
    });
    this.changed(dto, 'posted');
    this.realtime.emit({ roles: ['owner', 'manager', 'reception'] }, EVENTS.folioUpdated, { folioId, reservationId }, folioId);
    return dto;
  }

  /** Owner/manager. Frees the lines to be billed again; a room posting is reversed too. */
  async void(actor: AuthContext, id: string, reason: string): Promise<BillDto> {
    requireManager(actor, 'void a bill');
    let folioId: string | null = null;
    const dto = await this.prisma.$transaction(async (tx) => {
      const b = await this.load(tx, id);
      if (b.status === 'void') throw new ConflictException('This bill is already void');
      if (!this.paid(b).isZero()) throw new ConflictException('Refund the payments on this bill first');
      if (b.status === 'posted_to_room' && b.folioId) {
        const folio = await tx.folio.findUniqueOrThrow({ where: { id: b.folioId } });
        if (folio.status !== 'open') throw new ConflictException('The guest folio is already closed; adjust it from the reservation');
        await tx.folioCharge.updateMany({ where: { sourceKey: `bill:${b.id}`, voidedAt: null }, data: { voidedAt: new Date(), voidReason: `Bill ${b.number} voided: ${reason}` } });
        folioId = b.folioId;
      }
      await tx.bill.update({ where: { id }, data: { status: 'void', voidReason: reason, closedAt: new Date() } });
      await this.audit.record({ actor, action: 'bill.void', entity: 'bills', entityId: id, before: { status: b.status, total: money(b.total) }, reason }, tx);
      await this.afterChange(tx, b);
      return this.get(id, tx);
    });
    this.changed(dto);
    if (folioId) this.realtime.emit({ roles: ['owner', 'manager', 'reception'] }, EVENTS.folioUpdated, { folioId }, folioId);
    return dto;
  }

  // ── Receipt ──

  async receipt(id: string): Promise<ReceiptDto> {
    const [bill, s] = await Promise.all([this.get(id), this.settings.getAll()]);
    const W = 42;
    const lr = (l: string, r: string) => {
      const room = W - r.length - 1;
      return (l.length > room ? l.slice(0, room) : l).padEnd(room) + ' ' + r;
    };
    const center = (t: string) => ' '.repeat(Math.max(0, Math.floor((W - t.length) / 2))) + t;
    const rule = '-'.repeat(W);
    const where = bill.orders.map((o) => (o.tableLabel ? `Table ${o.tableLabel}` : ORDER_TYPE_LABELS[o.type])).filter((v, i, a) => a.indexOf(v) === i).join(', ');
    const out: string[] = [
      center(s.property_name),
      center(bill.status === 'void' ? `VOID BILL ${bill.number}` : `BILL ${bill.number}`),
      lr(`${formatDate(bill.businessDate)} ${localTime(s.timezone, new Date(bill.createdAt))}`, `#${bill.orders.map((o) => o.number).join(', #')}`),
      where,
      rule,
    ];
    for (const l of bill.lines) {
      out.push(lr(`${l.quantity} x ${l.name}`, formatMoney(l.amount)));
      for (const m of l.modifiers) out.push(`    + ${m}`);
    }
    out.push(rule, lr('Subtotal', formatMoney(bill.subtotal)));
    if (Number(bill.discount)) out.push(lr(`Discount${bill.discountReason ? ` (${bill.discountReason})` : ''}`, `-${formatMoney(bill.discount)}`));
    if (Number(bill.serviceCharge)) out.push(lr(`Service charge ${s.service_charge_pct}%`, formatMoney(bill.serviceCharge)));
    if (Number(bill.taxes.sscl)) out.push(lr(`SSCL ${s.sscl_pct}%`, formatMoney(bill.taxes.sscl)));
    if (Number(bill.taxes.vat)) out.push(lr(`VAT ${s.vat_pct}%`, formatMoney(bill.taxes.vat)));
    out.push(lr(`TOTAL ${s.currency}`, formatMoney(bill.total)));
    for (const p of bill.payments)
      out.push(lr(`${p.amount.startsWith('-') ? 'Refund' : 'Paid'} ${PAYMENT_METHOD_LABELS[p.method]}${p.currency !== 'LKR' ? ` ${p.currency} ${formatMoney(p.amount)}` : ''}`, formatMoney(p.amountLkr)));
    if (bill.status === 'posted_to_room' && bill.postedTo) out.push(lr(`Charged to room (${bill.postedTo.code})`, formatMoney(money(new D(bill.total).sub(bill.paid)))));
    else if (bill.status !== 'void') out.push(lr('Balance due', formatMoney(bill.due)));
    out.push(rule, center('Thank you - come again'));
    return {
      propertyName: s.property_name,
      currency: s.currency,
      rates: { serviceCharge: s.service_charge_pct, sscl: s.sscl_pct, vat: s.vat_pct },
      bill,
      text: out.join('\n'),
    };
  }
}
