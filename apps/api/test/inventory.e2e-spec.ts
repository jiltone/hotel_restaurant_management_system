import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import type { KotDto, OrderDto, PurchaseOrderDto, StockCountDto, StockItemDetailDto, StockItemDto } from '@tev/shared';
import { createUser, login, prisma, resetDb, startApp } from './helpers';

describe('Inventory: stock, recipes, deduction, purchase orders, counts (Phase 4)', () => {
  let app: INestApplication;
  let http: ReturnType<INestApplication['getHttpServer']>;
  let owner: string;
  let manager: string;
  let waiter: string;
  let kitchen: string;
  let storekeeper: string; // 'inventory' role
  let supplierId: string;
  let rice: StockItemDto; // kg, 10 @ 300
  let chicken: StockItemDto; // kg, 5 @ 1,500
  let friedRice: string; // menu item: 0.2 kg rice + 0.15 kg chicken

  const auth = (t: string) => ({ Authorization: `Bearer ${t}` });
  const post = (t: string, path: string, body: object = {}) => request(http).post(`/v1${path}`).set(auth(t)).send(body);
  const patch = (t: string, path: string, body: object) => request(http).patch(`/v1${path}`).set(auth(t)).send(body);
  const put = (t: string, path: string, body: object) => request(http).put(`/v1${path}`).set(auth(t)).send(body);
  const get = (t: string, path: string) => request(http).get(`/v1${path}`).set(auth(t));
  const onHand = async (id: string) => Number(((await get(owner, `/stock-items/${id}`).expect(200)).body as StockItemDetailDto).quantityOnHand);

  beforeAll(async () => {
    app = await startApp();
    http = app.getHttpServer();
  });
  beforeEach(async () => {
    await resetDb();
    const tok = async (role: 'owner' | 'manager' | 'waiter' | 'kitchen' | 'inventory') => {
      const u = await createUser(role);
      return (await login(app, u.username, u.password)).accessToken;
    };
    owner = await tok('owner');
    manager = await tok('manager');
    waiter = await tok('waiter');
    kitchen = await tok('kitchen');
    storekeeper = await tok('inventory');

    supplierId = (await post(storekeeper, '/suppliers', { name: 'Ella Market Traders', phone: '0771234567' }).expect(201)).body.id;
    rice = (await post(storekeeper, '/stock-items', { name: 'Basmati rice', category: 'kitchen', unit: 'kg', reorderLevel: 2, preferredSupplierId: supplierId, openingQuantity: 10, openingUnitCost: 300 }).expect(201)).body;
    chicken = (await post(storekeeper, '/stock-items', { name: 'Chicken', category: 'kitchen', unit: 'kg', reorderLevel: 1, openingQuantity: 5, openingUnitCost: 1500 }).expect(201)).body;

    const cat = (await post(owner, '/menu/categories', { name: 'Mains', kitchenStation: 'kitchen' }).expect(201)).body;
    friedRice = (await post(owner, '/menu/items', { categoryId: cat.id, name: 'Chicken fried rice', price: 1500 }).expect(201)).body.id;
    await put(storekeeper, `/menu/items/${friedRice}/recipe`, { lines: [{ stockItemId: rice.id, quantity: 0.2 }, { stockItemId: chicken.id, quantity: 0.15 }] }).expect(200);
  });
  afterAll(async () => {
    await app.close();
    await prisma.$disconnect();
  });

  /** Takeaway order of `n` fried rice, sent to the kitchen; returns the order and its ticket. */
  const sendOrder = async (n: number) => {
    const o = (await post(waiter, '/orders', { type: 'takeaway', items: [{ menuItemId: friedRice, quantity: n }] }).expect(201)).body as OrderDto;
    const sent = (await post(waiter, `/orders/${o.id}/send`).expect(200)).body as { order: OrderDto; kots: KotDto[] };
    return { order: sent.order, kot: sent.kots[0] };
  };

  it('enforces who can read and change stock', async () => {
    await get(waiter, '/stock-items').expect(403);
    await get(kitchen, '/stock-items').expect(200);
    await post(kitchen, '/stock-items', { name: 'X', category: 'kitchen', unit: 'kg' }).expect(403);
    await post(kitchen, `/stock-items/${rice.id}/movements`, { kind: 'wastage', quantity: 1, reason: 'spilt' }).expect(403);
    await post(waiter, '/suppliers', { name: 'X' }).expect(403);
    await put(waiter, `/menu/items/${friedRice}/recipe`, { lines: [] }).expect(403);
    // The storekeeper sees recipes without needing menu access.
    const recipes = (await get(storekeeper, '/recipes').expect(200)).body;
    expect(recipes[0]).toMatchObject({ menuItemName: 'Chicken fried rice', cost: '285.00', costPct: '19.0', costIncomplete: false });
  });

  it('keeps on-hand and weighted average cost from the ledger', async () => {
    expect(rice).toMatchObject({ quantityOnHand: '10.000', avgCost: '300.00', value: '3000.00', belowReorder: false, preferredSupplierName: 'Ella Market Traders' });

    // Cash purchase at the market: 10 kg @ 360 → avg (10×300 + 10×360) / 20 = 330.
    let r = (await post(storekeeper, `/stock-items/${rice.id}/movements`, { kind: 'purchase', quantity: 10, unitCost: 360 }).expect(201)).body as StockItemDetailDto;
    expect(r).toMatchObject({ quantityOnHand: '20.000', avgCost: '330.00' });
    await post(storekeeper, `/stock-items/${rice.id}/movements`, { kind: 'purchase', quantity: 1 }).expect(400); // needs a cost

    // Wastage and adjustments need a reason; they never change the average cost.
    await post(storekeeper, `/stock-items/${rice.id}/movements`, { kind: 'wastage', quantity: 1 }).expect(400);
    r = (await post(storekeeper, `/stock-items/${rice.id}/movements`, { kind: 'wastage', quantity: 1.5, reason: 'Weevils in one bag' }).expect(201)).body;
    expect(r).toMatchObject({ quantityOnHand: '18.500', avgCost: '330.00' });
    await post(storekeeper, `/stock-items/${rice.id}/movements`, { kind: 'adjustment', quantity: 1, reason: 'found a bag' }).expect(400); // needs in/out
    r = (await post(storekeeper, `/stock-items/${rice.id}/movements`, { kind: 'adjustment', direction: 'out', quantity: 0.5, reason: 'Staff lunch' }).expect(201)).body;
    expect(r.quantityOnHand).toBe('18.000');
    expect(r.movements.map((m) => m.kind)).toEqual(['adjustment', 'wastage', 'purchase', 'adjustment']);
    expect(r.movements[1]).toMatchObject({ delta: '-1.500', unitCost: '330.00', reason: 'Weevils in one bag' });

    // The unit is fixed once stock has moved; the ledger itself cannot be edited.
    await patch(storekeeper, `/stock-items/${rice.id}`, { unit: 'g' }).expect(409);
    await expect(prisma.stockMovement.updateMany({ where: { stockItemId: rice.id }, data: { reason: 'x' } })).rejects.toThrow(/append-only/);
  });

  it('deducts recipe stock once when the kitchen starts a ticket, and re-files voids after cooking as wastage', async () => {
    const { order, kot } = await sendOrder(2);
    expect(await onHand(rice.id)).toBe(10); // sending alone does not deduct

    await patch(kitchen, `/kots/${kot.id}`, { status: 'preparing' }).expect(200);
    expect(await onHand(rice.id)).toBe(9.6);
    expect(await onHand(chicken.id)).toBe(4.7);
    await patch(kitchen, `/kots/${kot.id}`, { status: 'ready' }).expect(200);
    expect(await onHand(rice.id)).toBe(9.6); // not twice

    const used = (await get(owner, `/stock-items/${rice.id}`).expect(200)).body as StockItemDetailDto;
    expect(used.movements[0]).toMatchObject({ kind: 'sale_consumption', delta: '-0.400', unitCost: '300.00', source: `Order #${order.number}` });

    // Voided after cooking: the food is gone, so stock stays down but is filed as wastage.
    await post(manager, `/orders/${order.id}/items/${order.items[0].id}/void`, { reason: 'Customer left' }).expect(200);
    const after = (await get(owner, `/stock-items/${rice.id}`).expect(200)).body as StockItemDetailDto;
    expect(after.quantityOnHand).toBe('9.600');
    expect(after.movements.slice(0, 2).map((m) => [m.kind, m.delta]).sort()).toEqual([
      ['sale_consumption', '0.400'],
      ['wastage', '-0.400'],
    ]);

    // Voided before the kitchen started: nothing was used, nothing is recorded.
    const second = await sendOrder(1);
    await post(manager, `/orders/${second.order.id}/items/${second.order.items[0].id}/void`, { reason: 'Changed mind' }).expect(200);
    expect(await onHand(rice.id)).toBe(9.6);

    // A ticket taken straight to ready (Start skipped) still deducts.
    const third = await sendOrder(1);
    await patch(kitchen, `/kots/${third.kot.id}`, { status: 'ready' }).expect(200);
    expect(await onHand(rice.id)).toBe(9.4);
  });

  it('never deducts twice when two screens start the same ticket at once', async () => {
    const { kot } = await sendOrder(3);
    const results = await Promise.all([
      patch(kitchen, `/kots/${kot.id}`, { status: 'preparing' }),
      patch(kitchen, `/kots/${kot.id}`, { status: 'preparing' }),
      patch(kitchen, `/kots/${kot.id}`, { status: 'ready' }),
    ]);
    expect(results.some((r) => r.status === 200)).toBe(true);
    expect(await onHand(rice.id)).toBe(9.4);
    expect(await prisma.stockMovement.count({ where: { stockItemId: rice.id, kind: 'sale_consumption' } })).toBe(1);
  });

  it('lists items at or under their reorder level', async () => {
    expect((await get(storekeeper, '/stock-items?belowReorder=true').expect(200)).body).toEqual([]);
    await post(storekeeper, `/stock-items/${chicken.id}/movements`, { kind: 'wastage', quantity: 4.2, reason: 'Freezer failed' }).expect(201);
    const low = (await get(storekeeper, '/stock-items?belowReorder=true').expect(200)).body as StockItemDto[];
    expect(low.map((i) => [i.name, i.quantityOnHand, i.belowReorder])).toEqual([['Chicken', '0.800', true]]);
    // Raising a reorder level can make an item low too.
    await patch(storekeeper, `/stock-items/${rice.id}`, { reorderLevel: 12 }).expect(200);
    expect(((await get(storekeeper, '/stock-items?belowReorder=true').expect(200)).body as StockItemDto[]).map((i) => i.name).sort()).toEqual(['Basmati rice', 'Chicken']);
    // Items in a live recipe cannot be archived.
    await patch(storekeeper, `/stock-items/${rice.id}`, { archived: true }).expect(409);
  });

  it('runs a purchase order from draft through partial and full receipt', async () => {
    const draft = (await post(storekeeper, '/purchase-orders', {
      supplierId,
      expectedOn: '2027-01-05',
      lines: [
        { stockItemId: rice.id, quantity: 20, unitCost: 310 },
        { stockItemId: chicken.id, quantity: 4, unitCost: 1600 },
      ],
    }).expect(201)).body as PurchaseOrderDto;
    expect(draft).toMatchObject({ status: 'draft', total: '12600.00', lineCount: 2, supplierName: 'Ella Market Traders' });
    expect(draft.number).toMatch(/^PO-\d{2}-0001$/);

    await post(storekeeper, `/purchase-orders/${draft.id}/receive`, { lines: [{ lineId: draft.lines[0].id, quantity: 1 }] }).expect(409); // not ordered yet
    const edited = (await patch(storekeeper, `/purchase-orders/${draft.id}`, { lines: [{ stockItemId: rice.id, quantity: 20, unitCost: 300 }, { stockItemId: chicken.id, quantity: 4, unitCost: 1600 }] }).expect(200)).body as PurchaseOrderDto;
    expect(edited.total).toBe('12400.00');
    const ordered = (await post(storekeeper, `/purchase-orders/${draft.id}/order`).expect(200)).body as PurchaseOrderDto;
    expect(ordered.status).toBe('ordered');
    await patch(storekeeper, `/purchase-orders/${draft.id}`, { notes: 'x' }).expect(409); // only drafts change

    // First delivery: half the rice, at the ordered price.
    const [riceLine, chickenLine] = ordered.lines;
    let po = (await post(storekeeper, `/purchase-orders/${draft.id}/receive`, { lines: [{ lineId: riceLine.id, quantity: 10 }] }).expect(200)).body as PurchaseOrderDto;
    expect(po.status).toBe('partially_received');
    expect(po.lines[0].quantityReceived).toBe('10.000');
    expect(await onHand(rice.id)).toBe(20);
    await post(storekeeper, `/purchase-orders/${draft.id}/cancel`, {}).expect(409); // something arrived

    // Second delivery: the rest, and the chicken cost more than ordered.
    po = (await post(storekeeper, `/purchase-orders/${draft.id}/receive`, { lines: [{ lineId: riceLine.id, quantity: 10 }, { lineId: chickenLine.id, quantity: 4, unitCost: 1700 }], note: 'Invoice 5531' }).expect(200)).body;
    expect(po.status).toBe('received');
    expect(po.receipts).toHaveLength(2);
    expect(await onHand(chicken.id)).toBe(9);
    const c = (await get(owner, `/stock-items/${chicken.id}`).expect(200)).body as StockItemDetailDto;
    expect(c.avgCost).toBe('1588.89'); // (5×1500 + 4×1700) / 9
    expect(c.movements[0]).toMatchObject({ kind: 'purchase', source: po.number, unitCost: '1700.00', reason: 'Invoice 5531' });
    await post(storekeeper, `/purchase-orders/${draft.id}/receive`, { lines: [{ lineId: riceLine.id, quantity: 1 }] }).expect(409);

    // Lists: open orders by default.
    expect((await get(storekeeper, '/purchase-orders').expect(200)).body).toEqual([]);
    expect((await get(storekeeper, '/purchase-orders?status=all').expect(200)).body).toHaveLength(1);

    // Another order: cancelled before anything arrives; a third is closed short.
    const second = (await post(storekeeper, '/purchase-orders', { supplierId, lines: [{ stockItemId: rice.id, quantity: 5, unitCost: 300 }] }).expect(201)).body as PurchaseOrderDto;
    expect(second.number).toMatch(/-0002$/);
    expect((await post(storekeeper, `/purchase-orders/${second.id}/cancel`, { reason: 'Supplier out of stock' }).expect(200)).body.status).toBe('cancelled');
    const third = (await post(storekeeper, '/purchase-orders', { supplierId, lines: [{ stockItemId: rice.id, quantity: 5, unitCost: 300 }] }).expect(201)).body as PurchaseOrderDto;
    await post(storekeeper, `/purchase-orders/${third.id}/order`).expect(200);
    await post(storekeeper, `/purchase-orders/${third.id}/receive`, { lines: [{ lineId: third.lines[0].id, quantity: 3 }] }).expect(200);
    expect((await post(storekeeper, `/purchase-orders/${third.id}/close`, { reason: 'Rest not coming' }).expect(200)).body.status).toBe('received');
  });

  it('posts a stock count as adjustments and flags lines outside the tolerance', async () => {
    // Sell some, so the system expects 9.6 kg rice and 4.7 kg chicken.
    const { kot } = await sendOrder(2);
    await patch(kitchen, `/kots/${kot.id}`, { status: 'preparing' }).expect(200);

    const count = (await post(storekeeper, '/stock-counts', {
      notes: 'Month end',
      lines: [
        { stockItemId: rice.id, counted: 9.5 }, // −0.1 kg = −1.0 %: within 2 %
        { stockItemId: chicken.id, counted: 4.2 }, // −0.5 kg = −10.6 %: flagged
      ],
    }).expect(201)).body as StockCountDto;
    expect(count.number).toMatch(/^SC-\d{2}-0001$/);
    expect(count).toMatchObject({ lineCount: 2, flaggedCount: 1, matchedCount: 0, tolerancePct: '2.0', varianceValue: '-780.00' });
    expect(count.lines.map((l) => [l.name, l.expected, l.counted, l.variance, l.variancePct, l.flagged])).toEqual([
      ['Basmati rice', '9.600', '9.500', '-0.100', '-1.0', false],
      ['Chicken', '4.700', '4.200', '-0.500', '-10.6', true],
    ]);

    // On-hand now matches the shelf; a recount the next minute matches exactly.
    expect(await onHand(rice.id)).toBe(9.5);
    expect(await onHand(chicken.id)).toBe(4.2);
    const recount = (await post(storekeeper, '/stock-counts', { lines: [{ stockItemId: rice.id, counted: 9.5 }, { stockItemId: chicken.id, counted: 4.2 }] }).expect(201)).body as StockCountDto;
    expect(recount).toMatchObject({ matchedCount: 2, flaggedCount: 0, varianceValue: '0.00' });
    expect((await get(storekeeper, '/stock-counts').expect(200)).body.map((c: StockCountDto) => c.number)).toEqual([recount.number, count.number]);

    const adj = (await get(owner, `/stock-items/${chicken.id}`).expect(200)).body as StockItemDetailDto;
    expect(adj.movements[0]).toMatchObject({ kind: 'adjustment', delta: '-0.500', source: count.number });
    await post(kitchen, '/stock-counts', { lines: [{ stockItemId: rice.id, counted: 1 }] }).expect(403);
  });
});
