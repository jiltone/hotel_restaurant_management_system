import { ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import type { Prisma } from '@prisma/client';
import {
  EVENTS,
  isBelowReorder,
  localDate,
  type CreateMovementInput,
  type CreateStockCountInput,
  type CreateStockItemInput,
  type MovementKind,
  type RecipeDto,
  type ReplaceRecipeInput,
  type StockCategory,
  type StockCountDto,
  type StockCountSummaryDto,
  type StockItemDetailDto,
  type StockItemDto,
  type StockItemListQuery,
  type UpdateStockItemInput,
} from '@tev/shared';
import { AuditService } from '../audit/audit.service';
import type { AuthContext } from '../common/auth-context';
import { PrismaService } from '../common/prisma.service';
import { RealtimeService } from '../realtime/realtime.service';
import { SettingsService } from '../settings/settings.service';
import { D, money, round2, type Dec, type Tx } from '../pms/pms.util';
import { userNames } from '../pos/pos.util';
import {
  LOW_STOCK_AUDIENCE,
  lockInventory,
  movementInclude,
  nextInvNumber,
  qty,
  round3,
  STOCK_AUDIENCE,
  stockItemInclude,
  toMovementDto,
  toStockItemDto,
} from './inventory.util';

export interface MovementArgs {
  stockItemId: string;
  kind: MovementKind;
  delta: Dec;
  /** Cost per unit. For stock coming in it updates the average cost; otherwise the average is recorded. */
  unitCost?: Dec | null;
  reason?: string | null;
  sourceOrderItemId?: string;
  sourcePoId?: string;
  sourceCountId?: string;
  createdBy: string | null;
  id?: string;
  /** Shared by the lines of one delivery so they group as one receipt. */
  at?: Date;
}

/**
 * Collects what changed inside a transaction so events go out only after it commits.
 * Pass one to every StockService call, then `stock.publish(effects)` after the commit.
 */
export class StockEffects {
  changed = new Set<string>();
  /** Items that crossed down to (or under) their reorder level. */
  fellBelow = new Set<string>();
}

@Injectable()
export class StockService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly realtime: RealtimeService,
    private readonly settings: SettingsService,
  ) {}

  // ── The ledger ──

  /** Row-locks stock items in id order, so concurrent writers never deadlock. */
  async lockItems(tx: Tx, ids: Iterable<string>) {
    const sorted = [...new Set(ids)].sort();
    if (sorted.length) await tx.$queryRaw`SELECT id FROM stock_items WHERE id = ANY(${sorted}::uuid[]) ORDER BY id FOR UPDATE`;
  }

  /**
   * Appends one movement and keeps quantity_on_hand and the weighted average cost in step.
   * On-hand may go negative (the kitchen keeps cooking); a count corrects it.
   */
  async move(tx: Tx, m: MovementArgs, fx: StockEffects) {
    if (m.delta.isZero()) return null;
    await this.lockItems(tx, [m.stockItemId]);
    const item = await tx.stockItem.findUnique({ where: { id: m.stockItemId } });
    if (!item) throw new NotFoundException('Stock item not found');
    const before = item.quantityOnHand;
    const after = before.add(m.delta);

    let avgCost = item.avgCost;
    if (m.delta.gt(0) && m.unitCost != null) {
      // Weighted average over what is physically there; negative stock counts as none.
      const base = D.max(before, 0);
      avgCost = base.isZero() || !item.avgCost ? m.unitCost : round2(base.mul(item.avgCost).add(m.delta.mul(m.unitCost)).div(base.add(m.delta)));
    }
    await tx.stockItem.update({ where: { id: item.id }, data: { quantityOnHand: after, avgCost, version: { increment: 1 } } });
    const movement = await tx.stockMovement.create({
      data: {
        id: m.id ?? randomUUID(),
        stockItemId: item.id,
        kind: m.kind,
        delta: m.delta,
        unitCost: m.unitCost ?? item.avgCost,
        reason: m.reason ?? null,
        sourceOrderItemId: m.sourceOrderItemId,
        sourcePoId: m.sourcePoId,
        sourceCountId: m.sourceCountId,
        createdBy: m.createdBy,
        ...(m.at ? { createdAt: m.at } : {}),
      },
    });
    fx.changed.add(item.id);
    const level = { reorderLevel: item.reorderLevel.toString() };
    if (!item.archivedAt && !isBelowReorder({ ...level, quantityOnHand: before.toString() }) && isBelowReorder({ ...level, quantityOnHand: after.toString() }))
      fx.fellBelow.add(item.id);
    return movement;
  }

  /**
   * Deducts recipe stock for a kitchen ticket's lines. Spec §3.5: this happens when the
   * kitchen starts the ticket, once per line (a claim on stock_deducted_at makes it idempotent).
   */
  async consumeForKot(tx: Tx, kotId: string, actorId: string | null, fx: StockEffects) {
    const lines = await tx.orderItem.findMany({
      where: { kotId, voidedAt: null, stockDeductedAt: null },
      include: { menuItem: { include: { recipe: true } }, order: { select: { number: true } } },
    });
    if (!lines.length) return;
    await this.lockItems(tx, lines.flatMap((l) => l.menuItem.recipe.map((r) => r.stockItemId)));
    const now = new Date();
    for (const line of lines) {
      const claimed = await tx.orderItem.updateMany({ where: { id: line.id, stockDeductedAt: null }, data: { stockDeductedAt: now } });
      if (!claimed.count) continue; // another request got there first
      for (const r of line.menuItem.recipe) {
        await this.move(
          tx,
          {
            stockItemId: r.stockItemId,
            kind: 'sale_consumption',
            delta: round3(r.quantity.mul(line.quantity)).neg(),
            reason: `${line.quantity}× ${line.nameSnapshot}`,
            sourceOrderItemId: line.id,
            createdBy: actorId,
          },
          fx,
        );
      }
    }
  }

  /**
   * A line voided after its stock was used: the food was made, so the stock stays used.
   * Re-files the consumption as wastage (a matching pair, net zero on hand) so reports
   * show it as waste rather than a sale. Spec §3.5.
   */
  async wasteVoidedLines(tx: Tx, orderItemIds: string[], actorId: string | null, reason: string, fx: StockEffects) {
    if (!orderItemIds.length) return;
    const used = await tx.stockMovement.findMany({ where: { sourceOrderItemId: { in: orderItemIds }, kind: 'sale_consumption' } });
    const net = new Map<string, { stockItemId: string; orderItemId: string; delta: Dec; unitCost: Dec | null }>();
    for (const m of used) {
      const key = `${m.sourceOrderItemId}:${m.stockItemId}`;
      const cur = net.get(key);
      net.set(key, { stockItemId: m.stockItemId, orderItemId: m.sourceOrderItemId!, delta: (cur?.delta ?? new D(0)).add(m.delta), unitCost: cur?.unitCost ?? m.unitCost });
    }
    for (const n of net.values()) {
      if (!n.delta.lt(0)) continue; // already re-filed
      const base = { stockItemId: n.stockItemId, unitCost: n.unitCost, sourceOrderItemId: n.orderItemId, createdBy: actorId };
      await tx.stockMovement.create({ data: { ...base, id: randomUUID(), kind: 'sale_consumption', delta: n.delta.neg(), reason: 'Voided after cooking: moved to wastage' } });
      await tx.stockMovement.create({ data: { ...base, id: randomUUID(), kind: 'wastage', delta: n.delta, reason: `Voided after cooking: ${reason}` } });
      fx.changed.add(n.stockItemId);
    }
  }

  /** Sends realtime updates for a committed transaction. */
  async publish(fx: StockEffects) {
    if (fx.changed.size) this.realtime.emit({ roles: [...STOCK_AUDIENCE] }, EVENTS.stockChanged, { ids: [...fx.changed] });
    if (!fx.fellBelow.size) return;
    const items = await this.prisma.stockItem.findMany({ where: { id: { in: [...fx.fellBelow] } }, include: stockItemInclude });
    for (const i of items) this.realtime.emit({ roles: [...LOW_STOCK_AUDIENCE] }, EVENTS.stockBelowReorder, toStockItemDto(i), i.id);
  }

  // ── Stock items ──

  async list(q: StockItemListQuery): Promise<StockItemDto[]> {
    const where: Prisma.StockItemWhereInput = {};
    if (!q.includeArchived) where.archivedAt = null;
    if (q.category) where.category = q.category;
    const items = await this.prisma.stockItem.findMany({ where, include: stockItemInclude, orderBy: [{ category: 'asc' }, { name: 'asc' }] });
    const dtos = items.map(toStockItemDto);
    return q.belowReorder ? dtos.filter((i) => i.belowReorder) : dtos;
  }

  async get(id: string, limit = 100): Promise<StockItemDetailDto> {
    const i = await this.prisma.stockItem.findUnique({ where: { id }, include: { ...stockItemInclude, recipeLines: { include: { menuItem: { select: { name: true } } } } } });
    if (!i) throw new NotFoundException('Stock item not found');
    const movements = await this.prisma.stockMovement.findMany({ where: { stockItemId: id }, include: movementInclude, orderBy: { createdAt: 'desc' }, take: limit });
    const names = await userNames(this.prisma, movements.map((m) => m.createdBy));
    return {
      ...toStockItemDto(i),
      movements: movements.map((m) => toMovementDto(m, names)),
      recipes: i.recipeLines.map((r) => ({ menuItemId: r.menuItemId, menuItemName: r.menuItem.name, quantity: qty(r.quantity) })).sort((a, b) => a.menuItemName.localeCompare(b.menuItemName)),
    };
  }

  async create(actor: AuthContext, body: CreateStockItemInput): Promise<StockItemDto> {
    const fx = new StockEffects();
    const dto = await this.prisma.$transaction(async (tx) => {
      if (body.preferredSupplierId) await this.checkSupplier(tx, body.preferredSupplierId);
      const id = body.id ?? randomUUID();
      await tx.stockItem.create({
        data: {
          id,
          name: body.name,
          category: body.category,
          unit: body.unit,
          reorderLevel: new D(body.reorderLevel),
          preferredSupplierId: body.preferredSupplierId ?? null,
        },
      });
      if (body.openingQuantity > 0)
        await this.move(tx, { stockItemId: id, kind: 'adjustment', delta: new D(body.openingQuantity), unitCost: new D(body.openingUnitCost ?? 0), reason: 'Opening stock', createdBy: actor.userId }, fx);
      const full = await tx.stockItem.findUniqueOrThrow({ where: { id }, include: stockItemInclude });
      await this.audit.record({ actor, action: 'stock_item.create', entity: 'stock_items', entityId: id, after: full }, tx);
      return toStockItemDto(full);
    });
    fx.changed.add(dto.id);
    await this.publish(fx);
    return dto;
  }

  async update(actor: AuthContext, id: string, body: UpdateStockItemInput): Promise<StockItemDto> {
    const { archived, reorderLevel, ...rest } = body;
    const fx = new StockEffects();
    const dto = await this.prisma.$transaction(async (tx) => {
      await this.lockItems(tx, [id]);
      const before = await tx.stockItem.findUnique({ where: { id } });
      if (!before) throw new NotFoundException('Stock item not found');
      if (rest.preferredSupplierId) await this.checkSupplier(tx, rest.preferredSupplierId);
      if (rest.unit && rest.unit !== before.unit && (await tx.stockMovement.count({ where: { stockItemId: id } })))
        throw new ConflictException('The unit cannot change once stock has moved; it would change what every quantity means. Create a new item instead.');
      if (archived && (await tx.recipe.count({ where: { stockItemId: id, menuItem: { archivedAt: null } } })))
        throw new ConflictException('Menu recipes still use this item. Remove it from those recipes first.');
      const after = await tx.stockItem.update({
        where: { id },
        data: {
          ...rest,
          ...(reorderLevel !== undefined ? { reorderLevel: new D(reorderLevel) } : {}),
          ...(archived === undefined ? {} : { archivedAt: archived ? new Date() : null }),
          version: { increment: 1 },
        },
        include: stockItemInclude,
      });
      await this.audit.record({ actor, action: 'stock_item.update', entity: 'stock_items', entityId: id, before, after }, tx);
      // Raising the reorder level can put an item on the low list without any movement.
      const out = toStockItemDto(after);
      if (out.belowReorder && !isBelowReorder({ quantityOnHand: before.quantityOnHand.toString(), reorderLevel: before.reorderLevel.toString() })) fx.fellBelow.add(id);
      return out;
    });
    fx.changed.add(id);
    await this.publish(fx);
    return dto;
  }

  /** Wastage, housekeeping use, cash purchases and adjustments entered by hand. */
  async record(actor: AuthContext, stockItemId: string, body: CreateMovementInput): Promise<StockItemDetailDto> {
    const fx = new StockEffects();
    await this.prisma.$transaction(async (tx) => {
      const item = await tx.stockItem.findUnique({ where: { id: stockItemId } });
      if (!item) throw new NotFoundException('Stock item not found');
      if (item.archivedAt) throw new ConflictException('This item is archived');
      const amount = new D(body.quantity);
      const out = body.kind === 'wastage' || body.kind === 'housekeeping_use' || (body.kind === 'adjustment' && body.direction === 'out');
      const m = await this.move(
        tx,
        {
          id: body.id,
          stockItemId,
          kind: body.kind,
          delta: out ? amount.neg() : amount,
          unitCost: !out && body.unitCost !== undefined ? new D(body.unitCost) : null,
          reason: body.reason?.trim() || null,
          createdBy: actor.userId,
        },
        fx,
      );
      await this.audit.record({ actor, action: `stock.${body.kind}`, entity: 'stock_movements', entityId: m?.id, after: m, reason: body.reason ?? null }, tx);
    });
    await this.publish(fx);
    return this.get(stockItemId);
  }

  private async checkSupplier(tx: Tx, id: string) {
    const s = await tx.supplier.findUnique({ where: { id } });
    if (!s) throw new NotFoundException('Supplier not found');
    if (s.archivedAt) throw new ConflictException('That supplier is archived');
  }

  // ── Recipes ──

  async recipes(): Promise<RecipeDto[]> {
    const items = await this.prisma.menuItem.findMany({
      include: { category: true, recipe: { include: { stockItem: true } } },
      orderBy: [{ category: { sortOrder: 'asc' } }, { name: 'asc' }],
    });
    return items.filter((i) => !i.archivedAt || i.recipe.length).map((i) => this.toRecipeDto(i));
  }

  async recipe(menuItemId: string): Promise<RecipeDto> {
    const i = await this.prisma.menuItem.findUnique({ where: { id: menuItemId }, include: { category: true, recipe: { include: { stockItem: true } } } });
    if (!i) throw new NotFoundException('Menu item not found');
    return this.toRecipeDto(i);
  }

  async replaceRecipe(actor: AuthContext, menuItemId: string, body: ReplaceRecipeInput): Promise<RecipeDto> {
    await this.prisma.$transaction(async (tx) => {
      const before = await tx.menuItem.findUnique({ where: { id: menuItemId }, include: { recipe: true } });
      if (!before) throw new NotFoundException('Menu item not found');
      const ids = body.lines.map((l) => l.stockItemId);
      const found = await tx.stockItem.findMany({ where: { id: { in: ids } } });
      if (found.length !== ids.length) throw new NotFoundException('A stock item in the recipe was not found');
      const archived = found.find((s) => s.archivedAt && !before.recipe.some((r) => r.stockItemId === s.id));
      if (archived) throw new ConflictException(`${archived.name} is archived`);
      await tx.recipe.deleteMany({ where: { menuItemId } });
      if (body.lines.length) await tx.recipe.createMany({ data: body.lines.map((l) => ({ menuItemId, stockItemId: l.stockItemId, quantity: new D(l.quantity) })) });
      await this.audit.record({ actor, action: 'recipe.replace', entity: 'recipes', entityId: menuItemId, before: before.recipe, after: body.lines }, tx);
    });
    this.realtime.emit({ roles: [...STOCK_AUDIENCE] }, EVENTS.stockChanged, { recipe: menuItemId });
    return this.recipe(menuItemId);
  }

  private toRecipeDto(i: Prisma.MenuItemGetPayload<{ include: { category: true; recipe: { include: { stockItem: true } } } }>): RecipeDto {
    let cost = new D(0);
    let incomplete = false;
    const lines = i.recipe
      .map((r) => {
        const c = r.stockItem.avgCost ? round2(r.quantity.mul(r.stockItem.avgCost)) : null;
        if (c) cost = cost.add(c);
        else incomplete = true;
        return { stockItemId: r.stockItemId, name: r.stockItem.name, unit: r.stockItem.unit, quantity: qty(r.quantity), cost: c ? money(c) : null };
      })
      .sort((a, b) => a.name.localeCompare(b.name));
    return {
      menuItemId: i.id,
      menuItemName: i.name,
      categoryName: i.category.name,
      price: money(i.price),
      archived: !!i.archivedAt,
      lines,
      cost: money(cost),
      costPct: i.price.gt(0) ? cost.div(i.price).mul(100).toFixed(1) : null,
      costIncomplete: incomplete && lines.length > 0,
    };
  }

  // ── Stock counts ──

  /**
   * Records a physical count. Each counted line's difference from the system becomes an
   * adjustment movement, so on-hand matches the shelf afterwards.
   */
  async count(actor: AuthContext, body: CreateStockCountInput): Promise<StockCountDto> {
    const fx = new StockEffects();
    const id = await this.prisma.$transaction(async (tx) => {
      await lockInventory(tx);
      const s = await this.settings.getAll(tx);
      await this.lockItems(tx, body.lines.map((l) => l.stockItemId));
      const items = await tx.stockItem.findMany({ where: { id: { in: body.lines.map((l) => l.stockItemId) } } });
      if (items.length !== body.lines.length) throw new NotFoundException('A counted stock item was not found');
      const byId = new Map(items.map((i) => [i.id, i]));
      const number = await nextInvNumber(tx, 'count', localDate(s.timezone).slice(2, 4));
      const count = await tx.stockCount.create({
        data: { id: body.id ?? randomUUID(), number, notes: body.notes?.trim() || null, tolerancePct: new D(s.stock_count_tolerance_pct), createdBy: actor.userId },
      });
      for (const l of body.lines) {
        const item = byId.get(l.stockItemId)!;
        const counted = new D(l.counted);
        await tx.stockCountLine.create({ data: { id: randomUUID(), countId: count.id, stockItemId: item.id, expected: item.quantityOnHand, counted, unitCost: item.avgCost } });
        await this.move(tx, { stockItemId: item.id, kind: 'adjustment', delta: counted.sub(item.quantityOnHand), reason: `Stock count ${number}`, sourceCountId: count.id, createdBy: actor.userId }, fx);
      }
      await this.audit.record({ actor, action: 'stock_count.create', entity: 'stock_counts', entityId: count.id, after: { number, lines: body.lines.length } }, tx);
      return count.id;
    });
    await this.publish(fx);
    return this.getCount(id);
  }

  async counts(): Promise<StockCountSummaryDto[]> {
    const counts = await this.prisma.stockCount.findMany({ include: { lines: true }, orderBy: { createdAt: 'desc' }, take: 100 });
    const names = await userNames(this.prisma, counts.map((c) => c.createdBy));
    return counts.map((c) => this.toCountSummary(c, names));
  }

  async getCount(id: string): Promise<StockCountDto> {
    const c = await this.prisma.stockCount.findUnique({ where: { id }, include: { lines: { include: { stockItem: true } } } });
    if (!c) throw new NotFoundException('Stock count not found');
    const names = await userNames(this.prisma, [c.createdBy]);
    const lines = c.lines
      .map((l) => {
        const v = this.variance(l, c.tolerancePct);
        return {
          stockItemId: l.stockItemId,
          name: l.stockItem.name,
          unit: l.stockItem.unit,
          category: l.stockItem.category as StockCategory,
          expected: qty(l.expected),
          counted: qty(l.counted),
          variance: qty(v.variance),
          variancePct: v.pct ? v.pct.toFixed(1) : null,
          varianceValue: v.value ? money(v.value) : null,
          flagged: v.flagged,
        };
      })
      .sort((a, b) => a.category.localeCompare(b.category) || a.name.localeCompare(b.name));
    return { ...this.toCountSummary(c, names), notes: c.notes, lines };
  }

  private variance(l: { expected: Dec; counted: Dec; unitCost: Dec | null }, tolerance: Dec) {
    const variance = l.counted.sub(l.expected);
    const pct = l.expected.isZero() ? null : variance.div(l.expected.abs()).mul(100);
    // With nothing expected, any stock found is off; otherwise compare against the tolerance.
    const flagged = pct ? pct.abs().gt(tolerance) : !variance.isZero();
    return { variance, pct, value: l.unitCost ? round2(variance.mul(l.unitCost)) : null, flagged };
  }

  private toCountSummary(c: Prisma.StockCountGetPayload<{ include: { lines: true } }>, names: Map<string, string>): StockCountSummaryDto {
    let value = new D(0);
    let flagged = 0;
    let matched = 0;
    for (const l of c.lines) {
      const v = this.variance(l, c.tolerancePct);
      if (v.value) value = value.add(v.value);
      if (v.flagged) flagged++;
      if (v.variance.isZero()) matched++;
    }
    return {
      id: c.id,
      number: c.number,
      createdAt: c.createdAt.toISOString(),
      createdByName: c.createdBy ? (names.get(c.createdBy) ?? null) : null,
      lineCount: c.lines.length,
      flaggedCount: flagged,
      matchedCount: matched,
      varianceValue: money(value),
      tolerancePct: c.tolerancePct.toFixed(1),
    };
  }
}
