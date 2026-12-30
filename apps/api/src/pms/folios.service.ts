import { BadRequestException, ConflictException, Injectable } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import type { Prisma } from '@prisma/client';
import {
  eachNight,
  formatDate,
  nightsBetween,
  type CreateChargeInput,
  type CreatePaymentInput,
  type FolioDto,
  type InvoiceDto,
  type Settings,
} from '@tev/shared';
import { AuditService } from '../audit/audit.service';
import type { AuthContext } from '../common/auth-context';
import { PrismaService } from '../common/prisma.service';
import { SettingsService } from '../settings/settings.service';
import {
  D,
  fromDate,
  money,
  paymentLkr,
  requireManager,
  round2,
  toChargeDto,
  toDate,
  toGuestDto,
  toPaymentDto,
  type Dec,
  type Tx,
} from './pms.util';

type ReservationForPosting = Prisma.ReservationGetPayload<{
  include: { rooms: { include: { room: true; roomType: true } }; folio: true };
}>;

@Injectable()
export class FoliosService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly settings: SettingsService,
  ) {}

  async balance(tx: Tx | PrismaService, folioId: string): Promise<{ charges: Dec; payments: Dec; balance: Dec }> {
    const [charges, payments] = await Promise.all([
      tx.folioCharge.findMany({ where: { folioId, voidedAt: null }, select: { amount: true } }),
      tx.payment.findMany({ where: { folioId }, select: { amount: true, fxRate: true } }),
    ]);
    const c = charges.reduce((s, x) => s.add(x.amount), new D(0));
    const p = payments.reduce((s, x) => s.add(paymentLkr(x)), new D(0));
    return { charges: c, payments: p, balance: c.sub(p) };
  }

  async get(id: string, tx: Tx | PrismaService = this.prisma): Promise<FolioDto> {
    const folio = await tx.folio.findUniqueOrThrow({
      where: { id },
      include: {
        charges: { orderBy: [{ serviceDate: 'asc' }, { createdAt: 'asc' }] },
        payments: { orderBy: { receivedAt: 'asc' } },
      },
    });
    const t = await this.balance(tx, id);
    return {
      id: folio.id,
      reservationId: folio.reservationId,
      status: folio.status,
      invoiceNumber: folio.invoiceNumber,
      charges: folio.charges.map(toChargeDto),
      payments: folio.payments.map(toPaymentDto),
      totals: { charges: money(t.charges), payments: money(t.payments), balance: money(t.balance) },
    };
  }

  /** Re-derive open/settled after a change on a checked-out stay. */
  private async refreshStatus(tx: Tx, folioId: string) {
    const folio = await tx.folio.findUniqueOrThrow({ where: { id: folioId }, include: { reservation: true } });
    if (folio.status === 'void' || folio.reservation?.status !== 'checked_out') return;
    const { balance } = await this.balance(tx, folioId);
    const status = balance.isZero() ? 'settled' : 'open';
    if (status !== folio.status) await tx.folio.update({ where: { id: folioId }, data: { status } });
  }

  private async openFolio(tx: Tx, folioId: string) {
    const folio = await tx.folio.findUniqueOrThrow({ where: { id: folioId } });
    if (folio.status === 'void') throw new ConflictException('This folio is void');
    return folio;
  }

  async addCharge(actor: AuthContext, folioId: string, body: CreateChargeInput, businessDate: string) {
    return this.prisma.$transaction(async (tx) => {
      await this.openFolio(tx, folioId);
      const qty = new D(body.quantity);
      const unit = new D(body.unitPrice);
      const charge = await tx.folioCharge.create({
        data: {
          id: body.id ?? randomUUID(),
          folioId,
          kind: body.kind,
          description: body.description,
          quantity: qty,
          unitPrice: unit,
          amount: round2(qty.mul(unit)),
          serviceDate: toDate(body.serviceDate ?? businessDate),
          createdBy: actor.userId,
        },
      });
      await this.audit.record({ actor, action: 'folio_charge.create', entity: 'folio_charges', entityId: charge.id, after: charge }, tx);
      await this.refreshStatus(tx, folioId);
      return this.get(folioId, tx);
    });
  }

  /** Voids a charge and any service-charge/tax lines derived from it. */
  async voidCharge(actor: AuthContext, folioId: string, chargeId: string, reason: string) {
    requireManager(actor, 'void a charge');
    return this.prisma.$transaction(async (tx) => {
      await this.openFolio(tx, folioId);
      const charge = await tx.folioCharge.findFirstOrThrow({ where: { id: chargeId, folioId } });
      if (charge.voidedAt) throw new ConflictException('This charge is already void');
      const now = new Date();
      const ids = [charge.id];
      if (charge.sourceKey) {
        const derived = await tx.folioCharge.findMany({
          where: { folioId, voidedAt: null, sourceKey: { startsWith: `${charge.sourceKey}:` } },
          select: { id: true },
        });
        ids.push(...derived.map((d) => d.id));
      }
      await tx.folioCharge.updateMany({ where: { id: { in: ids } }, data: { voidedAt: now, voidReason: reason } });
      await this.audit.record(
        { actor, action: 'folio_charge.void', entity: 'folio_charges', entityId: chargeId, before: charge, after: { voidedIds: ids }, reason },
        tx,
      );
      await this.refreshStatus(tx, folioId);
      return this.get(folioId, tx);
    });
  }

  async addPayment(actor: AuthContext, folioId: string, body: CreatePaymentInput) {
    if (body.amount < 0) requireManager(actor, 'record a refund');
    return this.prisma.$transaction(async (tx) => {
      await this.openFolio(tx, folioId);
      const payment = await tx.payment.create({
        data: {
          id: body.id ?? randomUUID(),
          folioId,
          method: body.method,
          amount: new D(body.amount),
          currency: body.currency,
          fxRate: body.currency === 'LKR' ? null : new D(body.fxRate!),
          reference: body.reference ?? null,
          receivedBy: actor.userId,
        },
      });
      await this.audit.record(
        { actor, action: body.amount < 0 ? 'payment.refund' : 'payment.create', entity: 'payments', entityId: payment.id, after: payment },
        tx,
      );
      await this.refreshStatus(tx, folioId);
      return this.get(folioId, tx);
    });
  }

  /**
   * Posts room-night charges (plus service charge / SSCL / VAT lines from settings) for every
   * night before `throughExclusive`. Idempotent: each line has a unique source_key, so a
   * night is never posted twice — not even after it has been voided.
   */
  async postNights(tx: Tx, reservation: ReservationForPosting, throughExclusive: string, settings: Settings, actor: AuthContext | null) {
    const folio = reservation.folio;
    if (!folio) return 0;
    const wanted: { rr: ReservationForPosting['rooms'][number]; night: string; key: string }[] = [];
    for (const rr of reservation.rooms) {
      const end = fromDate(rr.endDate) < throughExclusive ? fromDate(rr.endDate) : throughExclusive;
      for (const night of eachNight(fromDate(rr.startDate), end)) wanted.push({ rr, night, key: `night:${rr.id}:${night}` });
    }
    if (!wanted.length) return 0;
    const existing = await tx.folioCharge.findMany({
      where: { sourceKey: { in: wanted.map((w) => w.key) } },
      select: { sourceKey: true },
    });
    const have = new Set(existing.map((e) => e.sourceKey));
    const todo = wanted.filter((w) => !have.has(w.key));
    if (!todo.length) return 0;

    const pct = (n: number) => new D(n).div(100);
    const rows: Prisma.FolioChargeCreateManyInput[] = [];
    for (const { rr, night, key } of todo) {
      const label = rr.room ? `Room ${rr.room.number}` : rr.roomType.name;
      const base = new D(rr.nightlyRate);
      const common = { folioId: folio.id, serviceDate: toDate(night), createdBy: actor?.userId ?? null };
      rows.push({
        ...common,
        id: randomUUID(),
        kind: 'room_night',
        description: `${label} — night of ${formatDate(night)}`,
        quantity: new D(1),
        unitPrice: base,
        amount: base,
        sourceKey: key,
      });
      if (settings.prices_tax_inclusive) continue;
      const sc = round2(base.mul(pct(settings.service_charge_pct)));
      const sscl = round2(base.add(sc).mul(pct(settings.sscl_pct)));
      const vat = round2(base.add(sc).add(sscl).mul(pct(settings.vat_pct)));
      const extra: [string, string, Dec, string][] = [
        ['service_charge', `Service charge ${settings.service_charge_pct}%`, sc, 'sc'],
        ['tax', `SSCL ${settings.sscl_pct}%`, sscl, 'sscl'],
        ['tax', `VAT ${settings.vat_pct}%`, vat, 'vat'],
      ];
      for (const [kind, what, amount, suffix] of extra) {
        if (amount.isZero()) continue;
        rows.push({
          ...common,
          id: randomUUID(),
          kind,
          description: `${what} — ${label}, ${formatDate(night)}`,
          quantity: new D(1),
          unitPrice: amount,
          amount,
          sourceKey: `${key}:${suffix}`,
        });
      }
    }
    await tx.folioCharge.createMany({ data: rows, skipDuplicates: true });
    return todo.length;
  }

  async invoice(folioId: string): Promise<InvoiceDto> {
    const folio = await this.prisma.folio.findUniqueOrThrow({
      where: { id: folioId },
      include: { reservation: { include: { primaryGuest: true, rooms: { include: { room: true, roomType: true } } } } },
    });
    const r = folio.reservation;
    if (!r) throw new BadRequestException('This folio is not linked to a reservation');
    const [dto, settings] = await Promise.all([this.get(folioId), this.settings.getAll()]);
    const arrival = fromDate(r.arrival);
    const departure = fromDate(r.departure);
    return {
      propertyName: settings.property_name,
      invoiceNumber: folio.invoiceNumber,
      issuedAt: new Date().toISOString(),
      guest: toGuestDto(r.primaryGuest),
      reservation: {
        code: r.code,
        arrival,
        departure,
        nights: nightsBetween(arrival, departure),
        rooms: r.rooms.map((rr) => (rr.room ? `${rr.room.number} (${rr.roomType.name})` : rr.roomType.name)),
      },
      lines: dto.charges.filter((c) => !c.voidedAt),
      payments: dto.payments,
      totals: dto.totals,
      currency: settings.currency,
    };
  }
}
