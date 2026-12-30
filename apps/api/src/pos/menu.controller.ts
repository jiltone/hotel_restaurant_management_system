import { BadRequestException, Body, Controller, Delete, ForbiddenException, Get, NotFoundException, Param, ParseUUIDPipe, Patch, Post, Put, Query } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import {
  ACTIVE_ORDER_STATUSES,
  availabilitySchema,
  can,
  createMenuCategorySchema,
  createMenuItemSchema,
  createTableSchema,
  EVENTS,
  MENU_IMAGE_MAX_BYTES,
  menuImageSchema,
  replaceModifiersSchema,
  updateMenuCategorySchema,
  updateMenuItemSchema,
  updateTableSchema,
  type AvailabilityInput,
  type CreateMenuCategoryInput,
  type CreateMenuItemInput,
  type CreateTableInput,
  type MenuDto,
  type MenuImageDto,
  type MenuImageInput,
  type MenuItemDto,
  type ModifierInput,
  type OrderStatus,
  type ReplaceModifiersInput,
  type TableDto,
  type TableStatusDto,
  type UpdateMenuCategoryInput,
  type UpdateMenuItemInput,
  type UpdateTableInput,
} from '@tev/shared';
import { AuditService } from '../audit/audit.service';
import type { AuthContext } from '../common/auth-context';
import { Can, CurrentAuth } from '../common/decorators';
import { PrismaService } from '../common/prisma.service';
import { ZodPipe } from '../common/zod.pipe';
import { RealtimeService } from '../realtime/realtime.service';
import { D, money, type Tx } from '../pms/pms.util';
import { orderInclude, orderTotals, POS_ALL, toCategoryDto, toMenuItemDto, toTableDto, userNames } from './pos.util';

const archive = (archived: boolean | undefined) => (archived === undefined ? {} : { archivedAt: archived ? new Date() : null });

@Controller()
export class MenuController {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly realtime: RealtimeService,
  ) {}

  private menuChanged(kind: string, id: string) {
    this.realtime.emit({ roles: [...POS_ALL] }, EVENTS.menuChanged, { kind }, id);
  }

  // ── Menu ──

  @Get('menu')
  @Can('menu', 'read')
  async menu(@Query('includeArchived') includeArchived?: string): Promise<MenuDto> {
    const all = includeArchived === 'true';
    const [categories, items] = await Promise.all([
      this.prisma.menuCategory.findMany({ where: all ? {} : { archivedAt: null }, orderBy: [{ sortOrder: 'asc' }, { name: 'asc' }] }),
      this.prisma.menuItem.findMany({
        where: all ? {} : { archivedAt: null, category: { archivedAt: null } },
        include: { modifiers: true },
        orderBy: { name: 'asc' },
      }),
    ]);
    return { categories: categories.map(toCategoryDto), items: items.map(toMenuItemDto) };
  }

  @Post('menu/categories')
  @Can('menu', 'write')
  async createCategory(@CurrentAuth() actor: AuthContext, @Body(new ZodPipe(createMenuCategorySchema)) body: CreateMenuCategoryInput) {
    const c = await this.prisma.$transaction(async (tx) => {
      const created = await tx.menuCategory.create({ data: { ...body, id: body.id ?? randomUUID() } });
      await this.audit.record({ actor, action: 'menu_category.create', entity: 'menu_categories', entityId: created.id, after: created }, tx);
      return created;
    });
    this.menuChanged('category', c.id);
    return toCategoryDto(c);
  }

  @Patch('menu/categories/:id')
  @Can('menu', 'write')
  async updateCategory(@CurrentAuth() actor: AuthContext, @Param('id', ParseUUIDPipe) id: string, @Body(new ZodPipe(updateMenuCategorySchema)) body: UpdateMenuCategoryInput) {
    const { archived, ...rest } = body;
    const c = await this.prisma.$transaction(async (tx) => {
      const before = await tx.menuCategory.findUniqueOrThrow({ where: { id } });
      const after = await tx.menuCategory.update({ where: { id }, data: { ...rest, ...archive(archived) } });
      await this.audit.record({ actor, action: 'menu_category.update', entity: 'menu_categories', entityId: id, before, after }, tx);
      return after;
    });
    this.menuChanged('category', id);
    return toCategoryDto(c);
  }

  @Post('menu/items')
  @Can('menu', 'write')
  async createItem(@CurrentAuth() actor: AuthContext, @Body(new ZodPipe(createMenuItemSchema)) body: CreateMenuItemInput): Promise<MenuItemDto> {
    const { modifiers, ...data } = body;
    const item = await this.prisma.$transaction(async (tx) => {
      await tx.menuCategory.findUniqueOrThrow({ where: { id: data.categoryId } });
      const created = await tx.menuItem.create({ data: { ...data, id: data.id ?? randomUUID(), price: new D(data.price) } });
      await this.writeModifiers(tx, created.id, modifiers);
      const full = await tx.menuItem.findUniqueOrThrow({ where: { id: created.id }, include: { modifiers: true } });
      await this.audit.record({ actor, action: 'menu_item.create', entity: 'menu_items', entityId: created.id, after: full }, tx);
      return full;
    });
    this.menuChanged('item', item.id);
    return toMenuItemDto(item);
  }

  @Patch('menu/items/:id')
  @Can('menu', 'write')
  async updateItem(@CurrentAuth() actor: AuthContext, @Param('id', ParseUUIDPipe) id: string, @Body(new ZodPipe(updateMenuItemSchema)) body: UpdateMenuItemInput): Promise<MenuItemDto> {
    const { archived, price, ...rest } = body;
    const item = await this.prisma.$transaction(async (tx) => {
      const before = await tx.menuItem.findUniqueOrThrow({ where: { id } });
      if (rest.categoryId) await tx.menuCategory.findUniqueOrThrow({ where: { id: rest.categoryId } });
      const after = await tx.menuItem.update({
        where: { id },
        data: { ...rest, ...(price !== undefined ? { price: new D(price) } : {}), ...archive(archived), version: { increment: 1 } },
        include: { modifiers: true },
      });
      await this.audit.record({ actor, action: 'menu_item.update', entity: 'menu_items', entityId: id, before, after }, tx);
      return after;
    });
    this.menuChanged('item', id);
    return toMenuItemDto(item);
  }

  @Put('menu/items/:id/modifiers')
  @Can('menu', 'write')
  async replaceModifiers(@CurrentAuth() actor: AuthContext, @Param('id', ParseUUIDPipe) id: string, @Body(new ZodPipe(replaceModifiersSchema)) body: ReplaceModifiersInput): Promise<MenuItemDto> {
    const item = await this.prisma.$transaction(async (tx) => {
      const before = await tx.menuItem.findUniqueOrThrow({ where: { id }, include: { modifiers: true } });
      await this.writeModifiers(tx, id, body.modifiers);
      const after = await tx.menuItem.findUniqueOrThrow({ where: { id }, include: { modifiers: true } });
      await this.audit.record({ actor, action: 'menu_item.modifiers', entity: 'menu_items', entityId: id, before: before.modifiers, after: after.modifiers }, tx);
      return after;
    });
    this.menuChanged('item', id);
    return toMenuItemDto(item);
  }

  /** Mark an item sold out ("86") or back on. Kitchen staff may do this too. */
  @Patch('menu/items/:id/availability')
  @Can('menu', 'read')
  async availability(@CurrentAuth() actor: AuthContext, @Param('id', ParseUUIDPipe) id: string, @Body(new ZodPipe(availabilitySchema)) body: AvailabilityInput): Promise<MenuItemDto> {
    if (!can(actor.role, 'menu', 'write') && !can(actor.role, 'kots', 'write')) throw new ForbiddenException('You cannot change item availability');
    const item = await this.prisma.$transaction(async (tx) => {
      const after = await tx.menuItem.update({ where: { id }, data: { isAvailable: body.isAvailable }, include: { modifiers: true } });
      await this.audit.record({ actor, action: body.isAvailable ? 'menu_item.available' : 'menu_item.sold_out', entity: 'menu_items', entityId: id }, tx);
      return after;
    });
    this.menuChanged('availability', id);
    return toMenuItemDto(item);
  }

  // ── Photos ──

  @Get('menu/items/:id/image')
  @Can('menu', 'read')
  async image(@Param('id', ParseUUIDPipe) id: string): Promise<MenuImageDto> {
    const img = await this.prisma.menuItemImage.findUnique({ where: { menuItemId: id } });
    if (!img) throw new NotFoundException('This item has no photo');
    return { mimeType: img.mimeType as MenuImageDto['mimeType'], data: Buffer.from(img.data).toString('base64') };
  }

  @Put('menu/items/:id/image')
  @Can('menu', 'write')
  async setImage(@CurrentAuth() actor: AuthContext, @Param('id', ParseUUIDPipe) id: string, @Body(new ZodPipe(menuImageSchema)) body: MenuImageInput): Promise<MenuItemDto> {
    const data = Buffer.from(body.data, 'base64');
    if (!data.length || data.length > MENU_IMAGE_MAX_BYTES) throw new BadRequestException('The photo must be 1 MB or smaller');
    if (sniffImage(data) !== body.mimeType) throw new BadRequestException('The file is not a JPEG, PNG or WebP image');
    const item = await this.prisma.$transaction(async (tx) => {
      await tx.menuItem.findUniqueOrThrow({ where: { id } });
      await tx.menuItemImage.upsert({ where: { menuItemId: id }, create: { menuItemId: id, mimeType: body.mimeType, data }, update: { mimeType: body.mimeType, data } });
      const after = await tx.menuItem.update({ where: { id }, data: { imageUpdatedAt: new Date() }, include: { modifiers: true } });
      await this.audit.record({ actor, action: 'menu_item.image', entity: 'menu_items', entityId: id, after: { mimeType: body.mimeType, bytes: data.length } }, tx);
      return after;
    });
    this.menuChanged('image', id);
    return toMenuItemDto(item);
  }

  @Delete('menu/items/:id/image')
  @Can('menu', 'write')
  async removeImage(@CurrentAuth() actor: AuthContext, @Param('id', ParseUUIDPipe) id: string): Promise<MenuItemDto> {
    const item = await this.prisma.$transaction(async (tx) => {
      await tx.menuItemImage.deleteMany({ where: { menuItemId: id } });
      const after = await tx.menuItem.update({ where: { id }, data: { imageUpdatedAt: null }, include: { modifiers: true } });
      await this.audit.record({ actor, action: 'menu_item.image_removed', entity: 'menu_items', entityId: id }, tx);
      return after;
    });
    this.menuChanged('image', id);
    return toMenuItemDto(item);
  }

  /** Replace an item's modifiers: keeps matching ids, adds new ones, deletes the rest. */
  private async writeModifiers(tx: Tx, menuItemId: string, mods: ModifierInput[]) {
    const existing = await tx.menuItemModifier.findMany({ where: { menuItemId } });
    const keep = new Set(mods.filter((m) => m.id && existing.some((e) => e.id === m.id)).map((m) => m.id!));
    await tx.menuItemModifier.deleteMany({ where: { menuItemId, id: { notIn: [...keep] } } });
    let n = 0;
    for (const m of mods) {
      // Spread creation times so the list keeps the order it was entered in.
      const createdAt = new Date(Date.now() + n++);
      if (m.id && keep.has(m.id)) await tx.menuItemModifier.update({ where: { id: m.id }, data: { name: m.name, priceDelta: new D(m.priceDelta), createdAt } });
      else await tx.menuItemModifier.create({ data: { id: m.id ?? randomUUID(), menuItemId, name: m.name, priceDelta: new D(m.priceDelta), createdAt } });
    }
  }

  // ── Tables ──

  @Get('tables')
  @Can('orders', 'read')
  async tables(@Query('includeArchived') includeArchived?: string): Promise<TableDto[]> {
    const tables = await this.prisma.diningTable.findMany({ where: includeArchived === 'true' ? {} : { archivedAt: null } });
    return tables.sort(byLabel).map(toTableDto);
  }

  @Get('tables/status')
  @Can('orders', 'read')
  async tableStatus(): Promise<TableStatusDto[]> {
    const [tables, orders] = await Promise.all([
      this.prisma.diningTable.findMany({ where: { archivedAt: null } }),
      this.prisma.order.findMany({ where: { tableId: { not: null }, status: { in: ACTIVE_ORDER_STATUSES } }, include: orderInclude, orderBy: { createdAt: 'asc' } }),
    ]);
    const names = await userNames(this.prisma, orders.map((o) => o.waiterId));
    return tables.sort(byLabel).map((t) => {
      const mine = orders.filter((o) => o.tableId === t.id);
      const rows = mine.map((o) => ({
        id: o.id,
        number: o.number,
        status: o.status as OrderStatus,
        covers: o.covers,
        total: money(orderTotals(o).total),
        openedAt: o.createdAt.toISOString(),
        waiterName: o.waiterId ? (names.get(o.waiterId) ?? null) : null,
        readyKots: o.kots.filter((k) => k.status === 'ready').length,
      }));
      return { ...toTableDto(t), orders: rows, total: money(mine.reduce((s, o) => s.add(orderTotals(o).total), new D(0))) };
    });
  }

  @Post('tables')
  @Can('menu', 'write')
  async createTable(@CurrentAuth() actor: AuthContext, @Body(new ZodPipe(createTableSchema)) body: CreateTableInput) {
    const t = await this.prisma.$transaction(async (tx) => {
      const created = await tx.diningTable.create({ data: { ...body, id: body.id ?? randomUUID(), area: body.area ?? null } });
      await this.audit.record({ actor, action: 'table.create', entity: 'dining_tables', entityId: created.id, after: created }, tx);
      return created;
    });
    this.realtime.emit({ roles: [...POS_ALL] }, EVENTS.tablesChanged, {}, t.id);
    return toTableDto(t);
  }

  @Patch('tables/:id')
  @Can('menu', 'write')
  async updateTable(@CurrentAuth() actor: AuthContext, @Param('id', ParseUUIDPipe) id: string, @Body(new ZodPipe(updateTableSchema)) body: UpdateTableInput) {
    const { archived, ...rest } = body;
    const t = await this.prisma.$transaction(async (tx) => {
      const before = await tx.diningTable.findUniqueOrThrow({ where: { id } });
      if (archived && (await tx.order.count({ where: { tableId: id, status: { in: ACTIVE_ORDER_STATUSES } } })))
        throw new BadRequestException('This table has an open order. Move or close it first.');
      const after = await tx.diningTable.update({ where: { id }, data: { ...rest, ...archive(archived) } });
      await this.audit.record({ actor, action: 'table.update', entity: 'dining_tables', entityId: id, before, after }, tx);
      return after;
    });
    this.realtime.emit({ roles: [...POS_ALL] }, EVENTS.tablesChanged, {}, id);
    return toTableDto(t);
  }
}

/** The image type from the file's first bytes, so a mislabelled upload is refused. */
function sniffImage(b: Buffer): MenuImageDto['mimeType'] | null {
  if (b.length >= 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return 'image/jpeg';
  if (b.length >= 8 && b.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return 'image/png';
  if (b.length >= 12 && b.toString('ascii', 0, 4) === 'RIFF' && b.toString('ascii', 8, 12) === 'WEBP') return 'image/webp';
  return null;
}

const byLabel =(a: { label: string }, b: { label: string }) => a.label.localeCompare(b.label, undefined, { numeric: true });
