import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { addDays, localDate, type BillDto, type MenuItemDto, type OrderDto } from '@tev/shared';
import { createUser, login, prisma, resetDb, startApp } from './helpers';

describe('Restaurant POS: menu, orders, kitchen tickets, bills (Phase 3)', () => {
  let app: INestApplication;
  let http: ReturnType<INestApplication['getHttpServer']>;
  let owner: string;
  let waiter: string;
  let kitchen: string;
  let table1: string;
  let table2: string;
  let rice: MenuItemDto; // kitchen, 1,200 with "+ egg 150"
  let lime: MenuItemDto; // bar, 600
  let soup: MenuItemDto; // kitchen, 900, tax-inclusive
  const today = localDate('Asia/Colombo');

  const auth = (t: string) => ({ Authorization: `Bearer ${t}` });
  const post = (t: string, path: string, body: object = {}) => request(http).post(`/v1${path}`).set(auth(t)).send(body);
  const patch = (t: string, path: string, body: object) => request(http).patch(`/v1${path}`).set(auth(t)).send(body);
  const get = (t: string, path: string) => request(http).get(`/v1${path}`).set(auth(t));

  beforeAll(async () => {
    app = await startApp();
    http = app.getHttpServer();
  });
  beforeEach(async () => {
    await resetDb();
    const tok = async (role: 'owner' | 'waiter' | 'kitchen') => {
      const u = await createUser(role);
      return (await login(app, u.username, u.password)).accessToken;
    };
    owner = await tok('owner');
    waiter = await tok('waiter');
    kitchen = await tok('kitchen');

    const mains = (await post(owner, '/menu/categories', { name: 'Mains', kitchenStation: 'kitchen' }).expect(201)).body;
    const drinks = (await post(owner, '/menu/categories', { name: 'Drinks', kitchenStation: 'bar', sortOrder: 1 }).expect(201)).body;
    rice = (await post(owner, '/menu/items', { categoryId: mains.id, name: 'Chicken fried rice', price: 1200, modifiers: [{ name: 'Extra egg', priceDelta: 150 }, { name: 'No chilli' }] }).expect(201)).body;
    soup = (await post(owner, '/menu/items', { categoryId: mains.id, name: 'Pumpkin soup', price: 900, taxInclusive: true }).expect(201)).body;
    lime = (await post(owner, '/menu/items', { categoryId: drinks.id, name: 'Fresh lime', price: 600 }).expect(201)).body;
    table1 = (await post(owner, '/tables', { label: 'T1', seats: 4, area: 'Garden' }).expect(201)).body.id;
    table2 = (await post(owner, '/tables', { label: 'T2', seats: 2 }).expect(201)).body.id;
  });
  afterAll(async () => {
    await app.close();
    await prisma.$disconnect();
  });

  const order = async (t: string, items: object[], over: Record<string, unknown> = {}) =>
    (await post(t, '/orders', { type: 'dine_in', tableId: table1, covers: 2, items, ...over }).expect(201)).body as OrderDto;

  it('only owner/manager edit the menu; staff read it; kitchen can mark items sold out', async () => {
    await post(waiter, '/menu/items', { categoryId: rice.categoryId, name: 'X', price: 1 }).expect(403);
    const menu = (await get(waiter, '/menu').expect(200)).body;
    expect(menu.categories.map((c: { name: string }) => c.name)).toEqual(['Mains', 'Drinks']);
    expect(menu.items.find((i: MenuItemDto) => i.id === rice.id).modifiers.map((m: { name: string }) => m.name)).toEqual(['Extra egg', 'No chilli']);

    await patch(waiter, `/menu/items/${lime.id}/availability`, { isAvailable: false }).expect(403);
    await patch(kitchen, `/menu/items/${lime.id}/availability`, { isAvailable: false }).expect(200);
    const sold = await post(waiter, '/orders', { type: 'takeaway', items: [{ menuItemId: lime.id }] }).expect(409);
    expect(sold.body.message).toMatch(/Fresh lime is sold out/);
  });

  it('stores, serves and removes menu item photos; checks the file is really an image', async () => {
    expect(rice.imageVersion).toBeNull();
    await get(waiter, `/menu/items/${rice.id}/image`).expect(404);

    // A JPEG header plus enough bytes to pass for a (tiny) photo, and a ~300 kB one to prove the body limit.
    const jpeg = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(64, 1)]).toString('base64');
    const big = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(300_000, 7)]).toString('base64');
    const put = (t: string, body: object) => request(http).put(`/v1/menu/items/${rice.id}/image`).set(auth(t)).send(body);

    await put(waiter, { mimeType: 'image/jpeg', data: jpeg }).expect(403);
    await put(owner, { mimeType: 'image/png', data: jpeg }).expect(400); // says PNG, is JPEG
    await put(owner, { mimeType: 'image/jpeg', data: Buffer.from('<svg/>').toString('base64') }).expect(400);
    await put(owner, { mimeType: 'image/gif', data: jpeg }).expect(400);

    const first = (await put(owner, { mimeType: 'image/jpeg', data: big }).expect(200)).body as MenuItemDto;
    expect(first.imageVersion).toEqual(expect.any(String));
    const updated = (await put(owner, { mimeType: 'image/jpeg', data: jpeg }).expect(200)).body as MenuItemDto;
    expect(updated.imageVersion).not.toEqual(first.imageVersion);

    const img = (await get(waiter, `/menu/items/${rice.id}/image`).expect(200)).body;
    expect(img).toEqual({ mimeType: 'image/jpeg', data: jpeg });
    const menu = (await get(waiter, '/menu').expect(200)).body;
    expect(menu.items.find((i: MenuItemDto) => i.id === rice.id).imageVersion).toBe(updated.imageVersion);

    await request(http).delete(`/v1/menu/items/${rice.id}/image`).set(auth(waiter)).expect(403);
    const removed = (await request(http).delete(`/v1/menu/items/${rice.id}/image`).set(auth(owner)).expect(200)).body as MenuItemDto;
    expect(removed.imageVersion).toBeNull();
    await get(waiter, `/menu/items/${rice.id}/image`).expect(404);
  });

  it('runs dine-in service: order → kitchen tickets per station → served → bill → pay', async () => {
    const egg = rice.modifiers.find((m) => m.name === 'Extra egg')!;
    const o = await order(waiter, [
      { menuItemId: rice.id, quantity: 2, modifierIds: [egg.id], notes: 'one mild' },
      { menuItemId: lime.id, quantity: 2 },
    ]);
    expect(o.number).toBe(1);
    expect(o.status).toBe('open');
    expect(o.items[0]).toMatchObject({ name: 'Chicken fried rice', unitPrice: '1350.00', amount: '2700.00', station: 'kitchen' });
    expect(o.total).toBe('3900.00');
    expect((await order(waiter, [{ menuItemId: soup.id }], { tableId: table2 })).number).toBe(2);

    const status = (await get(waiter, '/tables/status').expect(200)).body;
    expect(status.find((t: { label: string }) => t.label === 'T1')).toMatchObject({ total: '3900.00' });

    // Send: one ticket for the kitchen, one for the bar.
    const sent = (await post(waiter, `/orders/${o.id}/send`).expect(200)).body;
    expect(sent.kots.map((k: { station: string }) => k.station).sort()).toEqual(['bar', 'kitchen']);
    expect(sent.order.status).toBe('sent');
    await post(waiter, `/orders/${o.id}/send`).expect(409);

    const bar = (await get(kitchen, '/kots?station=bar').expect(200)).body;
    expect(bar).toHaveLength(1);
    expect(bar[0]).toMatchObject({ orderNumber: 1, tableLabel: 'T1', items: [{ name: 'Fresh lime', quantity: 2 }] });
    const kitchenTicket = sent.kots.find((k: { station: string }) => k.station === 'kitchen');
    expect(kitchenTicket.items[0]).toMatchObject({ modifiers: ['Extra egg'], notes: 'one mild' });

    // Waiters can't cook; tickets only move forward.
    await patch(waiter, `/kots/${bar[0].id}`, { status: 'ready' }).expect(403);
    await patch(kitchen, `/kots/${bar[0].id}`, { status: 'preparing' }).expect(200);
    const ready = (await patch(kitchen, `/kots/${bar[0].id}`, { status: 'ready' }).expect(200)).body;
    expect(ready.readyAt).toBeTruthy();
    await patch(kitchen, `/kots/${bar[0].id}`, { status: 'preparing' }).expect(409);
    await patch(waiter, `/kots/${bar[0].id}`, { status: 'served' }).expect(200);
    await patch(kitchen, `/kots/${kitchenTicket.id}`, { status: 'served' }).expect(200);
    expect((await get(waiter, `/orders/${o.id}`).expect(200)).body.status).toBe('served');

    // Reprint is recorded.
    const printed = (await post(kitchen, `/kots/${bar[0].id}/reprint`).expect(200)).body;
    expect(printed.printedAt).toBeTruthy();

    // Bill: 3,900 + 10% service charge = 4,290.
    const bill = (await post(waiter, '/bills', { orderIds: [o.id] }).expect(201)).body as BillDto;
    expect(bill.number).toMatch(/^RB-\d{2}-0001$/);
    expect(bill).toMatchObject({ subtotal: '3900.00', serviceCharge: '390.00', total: '4290.00', due: '4290.00', status: 'open' });
    await post(waiter, '/bills', { orderIds: [o.id] }).expect(409); // nothing left to bill

    await post(waiter, `/bills/${bill.id}/payments`, { method: 'cash', amount: 5000 }).expect(400); // over-paying
    await post(waiter, `/bills/${bill.id}/payments`, { method: 'cash', amount: 2000 }).expect(201);
    const paid = (await post(waiter, `/bills/${bill.id}/payments`, { method: 'card', amount: 2290, reference: '4411' }).expect(201)).body;
    expect(paid).toMatchObject({ status: 'paid', paid: '4290.00', due: '0.00' });

    expect((await get(waiter, `/orders/${o.id}`).expect(200)).body.status).toBe('billed');
    const after = (await get(waiter, '/tables/status').expect(200)).body;
    expect(after.find((t: { label: string }) => t.label === 'T1').orders).toHaveLength(0);

    const receipt = (await get(waiter, `/bills/${bill.id}/receipt`).expect(200)).body;
    expect(receipt.text).toMatch(/TOTAL LKR\s+4,290\.00/);
    expect(receipt.text).toMatch(/\+ Extra egg/);
  });

  it('tax-inclusive items add no service charge', async () => {
    const o = await order(waiter, [{ menuItemId: soup.id }, { menuItemId: lime.id }]);
    const bill = (await post(waiter, '/bills', { orderIds: [o.id] }).expect(201)).body;
    expect(bill).toMatchObject({ subtotal: '1500.00', serviceCharge: '60.00', total: '1560.00' });
  });

  it('splits one order across bills and merges two orders into one', async () => {
    const a = await order(waiter, [{ menuItemId: rice.id, quantity: 3 }, { menuItemId: lime.id, quantity: 1 }]);
    const riceLine = a.items[0].id;
    const one = (await post(waiter, '/bills', { lines: [{ orderItemId: riceLine, quantity: 1 }] }).expect(201)).body;
    expect(one.subtotal).toBe('1200.00');
    const over = await post(waiter, '/bills', { lines: [{ orderItemId: riceLine, quantity: 3 }] }).expect(409);
    expect(over.body.message).toMatch(/Only 2 × Chicken fried rice left/);

    const b = await order(waiter, [{ menuItemId: lime.id, quantity: 2 }], { tableId: table2 });
    const merged = (await post(waiter, '/bills', { orderIds: [a.id, b.id] }).expect(201)).body as BillDto;
    // Remaining 2 rice + 1 lime from A, 2 lime from B.
    expect(merged.subtotal).toBe(String((2 * 1200 + 600 + 2 * 600).toFixed(2)));
    expect(merged.orders.map((x) => x.tableLabel)).toEqual(['T1', 'T2']);

    const after = (await get(waiter, `/orders/${a.id}`).expect(200)).body as OrderDto;
    expect(after.unbilledTotal).toBe('0.00');
    expect(after.bills).toHaveLength(2);
  });

  it('voids: unsent lines are free to remove; sent lines need a manager; billed lines need the bill voided', async () => {
    const o = await order(waiter, [{ menuItemId: rice.id }, { menuItemId: lime.id }]);
    const removed = (await post(waiter, `/orders/${o.id}/items/${o.items[1].id}/void`, {}).expect(200)).body as OrderDto;
    expect(removed.items[1].voidReason).toBe('Removed before sending');
    expect(removed.total).toBe('1200.00');

    const sent = (await post(waiter, `/orders/${o.id}/send`).expect(200)).body;
    expect(sent.kots).toHaveLength(1); // only the kitchen — the lime was removed
    await post(waiter, `/orders/${o.id}/items/${o.items[0].id}/void`, { reason: 'Guest left' }).expect(403);
    await post(owner, `/orders/${o.id}/items/${o.items[0].id}/void`, {}).expect(400); // reason
    await post(owner, `/orders/${o.id}/items/${o.items[0].id}/void`, { reason: 'Guest changed mind' }).expect(200);
    const kots = (await get(kitchen, '/kots?status=cancelled').expect(200)).body;
    expect(kots).toHaveLength(1);

    const o2 = await order(waiter, [{ menuItemId: lime.id }], { tableId: table2 });
    const bill = (await post(waiter, '/bills', { orderIds: [o2.id] }).expect(201)).body;
    await post(owner, `/orders/${o2.id}/items/${o2.items[0].id}/void`, { reason: 'Mistake here' }).expect(409);
    await post(waiter, `/bills/${bill.id}/void`, { reason: 'Wrong bill' }).expect(403);
    await post(owner, `/bills/${bill.id}/void`, { reason: 'Wrong bill' }).expect(200);
    await post(owner, `/orders/${o2.id}/items/${o2.items[0].id}/void`, {}).expect(200);
  });

  it('discounts within the limit for staff; over the limit needs a manager', async () => {
    const o = await order(waiter, [{ menuItemId: rice.id, quantity: 5 }]); // 6,000
    await post(waiter, '/bills', { orderIds: [o.id], discount: 300 }).expect(400); // reason needed
    const bill = (await post(waiter, '/bills', { orderIds: [o.id], discount: 300, discountReason: 'Regular guest' }).expect(201)).body;
    // (6,000 − 300) + 10% = 6,270
    expect(bill).toMatchObject({ discount: '300.00', serviceCharge: '570.00', total: '6270.00' });
    await patch(waiter, `/bills/${bill.id}`, { discount: 1200, discountReason: 'Birthday' }).expect(403);
    const big = (await patch(owner, `/bills/${bill.id}`, { discount: 1200, discountReason: 'Birthday' }).expect(200)).body;
    expect(big.total).toBe('5280.00');
  });

  it('moves an order to another table and posts room service to the guest folio', async () => {
    const o = await order(waiter, [{ menuItemId: lime.id }]);
    const moved = (await post(waiter, `/orders/${o.id}/transfer`, { tableId: table2 }).expect(200)).body;
    expect(moved.table.label).toBe('T2');

    // A checked-in guest.
    const type = (await post(owner, '/room-types', { name: 'Cabana', maxAdults: 2, baseRate: 15000 }).expect(201)).body;
    const room = (await post(owner, '/rooms', { number: '01', roomTypeId: type.id }).expect(201)).body;
    const res = (
      await post(owner, '/reservations', {
        guest: { fullName: 'Ravi Perera' },
        source: 'walk_in',
        arrival: today,
        departure: addDays(today, 1),
        adults: 2,
        rooms: [{ roomTypeId: type.id, roomId: room.id }],
      }).expect(201)
    ).body;

    await post(waiter, '/orders', { type: 'room_service', reservationId: res.id, items: [{ menuItemId: rice.id }] }).expect(400); // not checked in
    await post(owner, `/reservations/${res.id}/check-in`).expect(200);
    const inHouse = (await get(waiter, '/pos/in-house').expect(200)).body;
    expect(inHouse).toEqual([expect.objectContaining({ code: res.code, guestName: 'Ravi Perera', rooms: ['01'] })]);

    const rs = await order(waiter, [{ menuItemId: rice.id }], { type: 'room_service', tableId: null, reservationId: res.id });
    expect(rs.reservation?.rooms).toEqual(['01']);
    const bill = (await post(waiter, '/bills', { orderIds: [rs.id] }).expect(201)).body;
    const posted = (await post(waiter, `/bills/${bill.id}/post-to-room`, { reservationId: res.id }).expect(200)).body as BillDto;
    expect(posted.status).toBe('posted_to_room');
    expect(posted.postedTo?.code).toBe(res.code);

    const folio = (await get(owner, `/folios/${res.folio.id}`).expect(200)).body;
    const charge = folio.charges.find((c: { kind: string }) => c.kind === 'restaurant');
    expect(charge).toMatchObject({ amount: '1320.00' });
    expect(charge.description).toMatch(/RB-\d{2}-0001 \(Room service\)/);
    await post(waiter, `/bills/${bill.id}/payments`, { method: 'cash', amount: 100 }).expect(409);

    // Voiding the bill reverses the room charge.
    await post(owner, `/bills/${bill.id}/void`, { reason: 'Charged in error' }).expect(200);
    const folio2 = (await get(owner, `/folios/${res.folio.id}`).expect(200)).body;
    expect(folio2.totals.balance).toBe('0.00');
  });
});
