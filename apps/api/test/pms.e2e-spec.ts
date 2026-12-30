import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { addDays, localDate, type FolioDto, type ReservationDto } from '@tev/shared';
import { createUser, login, prisma, resetDb, startApp } from './helpers';

describe('PMS: rooms, reservations, folios (Phase 2)', () => {
  let app: INestApplication;
  let http: ReturnType<INestApplication['getHttpServer']>;
  let owner: string;
  let reception: string;
  let deluxe: { id: string };
  let family: { id: string };
  let rooms: Record<string, string>; // number → id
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
    const o = await createUser('owner');
    owner = (await login(app, o.username, o.password)).accessToken;
    const r = await createUser('reception');
    reception = (await login(app, r.username, r.password)).accessToken;

    deluxe = (await post(owner, '/room-types', { name: 'Deluxe Double', maxAdults: 2, baseRate: 20000 }).expect(201)).body;
    family = (await post(owner, '/room-types', { name: 'Family Villa', maxAdults: 4, maxChildren: 2, baseRate: 35000 }).expect(201)).body;
    rooms = {};
    for (const [number, type] of [['101', deluxe], ['102', deluxe], ['201', family]] as const) {
      rooms[number] = (await post(owner, '/rooms', { number, roomTypeId: type.id }).expect(201)).body.id;
    }
  });
  afterAll(async () => {
    await app.close();
    await prisma.$disconnect();
  });

  const book = (t: string, over: Record<string, unknown> = {}) =>
    post(t, '/reservations', {
      guest: { fullName: 'Anna Schmidt', phone: '+49 151 0000', country: 'Germany' },
      source: 'booking_com',
      arrival: today,
      departure: addDays(today, 2),
      adults: 2,
      rooms: [{ roomTypeId: deluxe.id }],
      ...over,
    });

  it('only owner/manager can set up rooms; reception can read them', async () => {
    await post(reception, '/room-types', { name: 'X', maxAdults: 1, baseRate: 1 }).expect(403);
    const list = await get(reception, '/rooms').expect(200);
    expect(list.body.map((r: { number: string }) => r.number)).toEqual(['101', '102', '201']);
    const types = await get(reception, '/room-types').expect(200);
    expect(types.body.find((t: { name: string }) => t.name === 'Deluxe Double').roomCount).toBe(2);
  });

  it('availability counts bookings per type and refuses overbooking', async () => {
    const before = await get(reception, `/availability?from=${today}&to=${addDays(today, 2)}`).expect(200);
    expect(before.body.roomTypes.find((t: { name: string }) => t.name === 'Deluxe Double').available).toBe(2);

    await book(reception).expect(201);
    await book(reception).expect(201);
    const after = await get(reception, `/availability?from=${today}&to=${addDays(today, 2)}`).expect(200);
    expect(after.body.roomTypes.find((t: { name: string }) => t.name === 'Deluxe Double').available).toBe(0);

    const third = await book(reception).expect(409);
    expect(third.body.message).toMatch(/Only 0 Deluxe Double/);
    // A back-to-back stay starting on the departure date is fine.
    await book(reception, { arrival: addDays(today, 2), departure: addDays(today, 4) }).expect(201);
  });

  it('the same room cannot be double-booked; cancelling releases it', async () => {
    const a = (await book(reception, { rooms: [{ roomTypeId: deluxe.id, roomId: rooms['101'] }] }).expect(201)).body as ReservationDto;
    expect(a.code).toMatch(/^TEV-\d{2}-0001$/);
    expect(a.rooms[0].roomNumber).toBe('101');

    const clash = await book(reception, { rooms: [{ roomTypeId: deluxe.id, roomId: rooms['101'] }] }).expect(409);
    expect(clash.body.message).toMatch(/not free/);

    await post(reception, `/reservations/${a.id}/cancel`, {}).expect(400); // reason required
    const cancelled = (await post(reception, `/reservations/${a.id}/cancel`, { reason: 'Guest changed plans' }).expect(200)).body;
    expect(cancelled.status).toBe('cancelled');
    expect(cancelled.rooms[0].roomId).toBeNull();
    expect(cancelled.folio.status).toBe('void');

    const b = (await book(reception, { rooms: [{ roomTypeId: deluxe.id, roomId: rooms['101'] }] }).expect(201)).body;
    expect(b.code).toMatch(/-0002$/);
  });

  it('runs a full stay: book → assign → check-in → night audit → charges → pay → check-out', async () => {
    const r = (await book(reception).expect(201)).body as ReservationDto;
    expect(r.status).toBe('confirmed');
    expect(r.rooms[0].nightlyRate).toBe('20000.00');
    expect(r.folio?.balance).toBe('0.00');

    // Check-in needs a room…
    await post(reception, `/reservations/${r.id}/check-in`).expect(409);
    await post(reception, `/reservations/${r.id}/assign-room`, { reservationRoomId: r.rooms[0].id, roomId: rooms['102'] }).expect(200);
    // …and a clean one.
    await patch(reception, `/rooms/${rooms['102']}/housekeeping`, { status: 'dirty' }).expect(200);
    const dirty = await post(reception, `/reservations/${r.id}/check-in`).expect(409);
    expect(dirty.body.message).toMatch(/Room 102 is dirty/);
    await patch(reception, `/rooms/${rooms['102']}/housekeeping`, { status: 'inspected' }).expect(200);
    const inHouse = (await post(reception, `/reservations/${r.id}/check-in`).expect(200)).body as ReservationDto;
    expect(inHouse.status).toBe('checked_in');

    const desk = await get(reception, '/front-desk').expect(200);
    expect(desk.body.counts.occupied).toBe(1);
    expect(desk.body.rooms.find((x: { number: string }) => x.number === '102').occupiedBy.code).toBe(r.code);

    // Night audit posts tonight's room night + 10% service charge, exactly once.
    await post(reception, '/night-audit/run', { businessDate: today }).expect(403);
    const run1 = await post(owner, '/night-audit/run', { businessDate: today }).expect(200);
    expect(run1.body).toMatchObject({ reservations: 1, chargesPosted: 1 });
    const run2 = await post(owner, '/night-audit/run', { businessDate: today }).expect(200);
    expect(run2.body.chargesPosted).toBe(0);

    const folioId = inHouse.folio!.id;
    let folio = (await get(reception, `/folios/${folioId}`).expect(200)).body as FolioDto;
    expect(folio.charges.map((c) => [c.kind, c.amount])).toEqual([
      ['room_night', '20000.00'],
      ['service_charge', '2000.00'],
    ]);

    folio = (await post(reception, `/folios/${folioId}/charges`, { kind: 'laundry', description: 'Laundry', quantity: 3, unitPrice: 500 }).expect(201)).body;
    expect(folio.totals.balance).toBe('23500.00');

    // Reception cannot void; the owner can, and voiding a night also voids its service charge.
    const night = folio.charges.find((c) => c.kind === 'room_night')!;
    await post(reception, `/folios/${folioId}/charges/${night.id}/void`, { reason: 'Complimentary night' }).expect(403);
    folio = (await post(owner, `/folios/${folioId}/charges/${night.id}/void`, { reason: 'Complimentary night' }).expect(200)).body;
    expect(folio.totals.balance).toBe('1500.00');
    expect(folio.charges.filter((c) => c.voidedAt).map((c) => c.kind).sort()).toEqual(['room_night', 'service_charge']);

    // Checking out leaves early (today) → one night kept; the voided night is not re-posted.
    const blocked = await post(reception, `/reservations/${r.id}/check-out`, {}).expect(409);
    expect(blocked.body.message).toMatch(/Balance of 1500.00 LKR/);
    await post(reception, `/reservations/${r.id}/check-out`, { override: true, reason: 'x' }).expect(403); // reception cannot override

    // Pay in USD: 5 × 300 = 1500 LKR.
    await post(reception, `/folios/${folioId}/payments`, { method: 'cash', amount: 5, currency: 'usd' }).expect(400); // needs fxRate
    folio = (await post(reception, `/folios/${folioId}/payments`, { method: 'cash', amount: 5, currency: 'USD', fxRate: 300 }).expect(201)).body;
    expect(folio.payments[0].amountLkr).toBe('1500.00');
    expect(folio.totals.balance).toBe('0.00');
    await post(reception, `/folios/${folioId}/payments`, { method: 'cash', amount: -100 }).expect(403); // refunds: managers only

    const out = (await post(reception, `/reservations/${r.id}/check-out`, {}).expect(200)).body as ReservationDto;
    expect(out.status).toBe('checked_out');
    expect(out.departure).toBe(addDays(today, 1));
    expect(out.folio).toMatchObject({ status: 'settled', balance: '0.00' });
    expect(out.folio?.invoiceNumber).toMatch(/^INV-\d{2}-0001$/);

    const room = await prisma.room.findUniqueOrThrow({ where: { id: rooms['102'] } });
    expect(room.housekeepingStatus).toBe('dirty');
    const tasks = await get(reception, '/housekeeping-tasks?openOnly=true').expect(200);
    expect(tasks.body).toHaveLength(1);
    await patch(reception, `/housekeeping-tasks/${tasks.body[0].id}`, { status: 'done' }).expect(200);
    expect((await prisma.room.findUniqueOrThrow({ where: { id: rooms['102'] } })).housekeepingStatus).toBe('clean');

    const invoice = await get(reception, `/folios/${folioId}/invoice`).expect(200);
    expect(invoice.body).toMatchObject({ propertyName: 'Thattagala Ella Nature Villa', invoiceNumber: out.folio?.invoiceNumber });
    expect(invoice.body.lines.map((l: { kind: string }) => l.kind)).toEqual(['laundry']);

    const actions = (await prisma.auditLog.findMany({ where: { entityId: r.id }, orderBy: { id: 'asc' } })).map((a) => a.action);
    expect(actions).toEqual(['reservation.create', 'reservation.assign_room', 'reservation.check_in', 'reservation.check_out']);
  });

  it('check-out preview shows the final bill (unposted nights included) without changing anything', async () => {
    const r = (await book(reception, { rooms: [{ roomTypeId: deluxe.id, roomId: rooms['101'] }] }).expect(201)).body as ReservationDto;
    await post(reception, `/reservations/${r.id}/check-in`).expect(200);
    const preview = await get(reception, `/reservations/${r.id}/check-out-preview`).expect(200);
    expect(preview.body).toEqual({ departure: addDays(today, 1), nightsToPost: 1, balance: '22000.00', currency: 'LKR' });
    // Nothing was written: no charges, dates unchanged, still in house.
    expect(await prisma.folioCharge.count()).toBe(0);
    const again = (await get(reception, `/reservations/${r.id}`).expect(200)).body as ReservationDto;
    expect(again).toMatchObject({ status: 'checked_in', departure: addDays(today, 2) });
    // Paying the previewed amount lets check-out go through.
    await post(reception, `/folios/${r.folio!.id}/payments`, { method: 'card', amount: 22000 }).expect(201);
    await post(reception, `/reservations/${r.id}/check-out`).expect(200);
  });

  it('rate plans set the locked nightly rate; date changes respect availability', async () => {
    const plan = (
      await post(owner, '/rate-plans', {
        roomTypeId: family.id,
        name: 'High season BB',
        mealPlan: 'BB',
        validFrom: addDays(today, -10),
        validTo: addDays(today, 60),
        nightlyRate: 42000,
      }).expect(201)
    ).body;
    const quote = await get(reception, `/availability?from=${today}&to=${addDays(today, 3)}`).expect(200);
    const fam = quote.body.roomTypes.find((t: { name: string }) => t.name === 'Family Villa');
    expect(fam.rates.map((x: { nightlyRate: string }) => x.nightlyRate)).toEqual(['35000.00', '42000.00']);

    const r = (await book(reception, { rooms: [{ roomTypeId: family.id, ratePlanId: plan.id }], departure: addDays(today, 3) }).expect(201))
      .body as ReservationDto;
    expect(r.rooms[0]).toMatchObject({ nightlyRate: '42000.00', mealPlan: 'BB' });

    // The only family villa is taken, so a second overlapping booking can't be stretched over it.
    const other = (await book(reception, { rooms: [{ roomTypeId: family.id }], arrival: addDays(today, 3), departure: addDays(today, 5) }).expect(201))
      .body as ReservationDto;
    await patch(reception, `/reservations/${other.id}`, { arrival: addDays(today, 2) }).expect(409);
    const moved = (await patch(reception, `/reservations/${other.id}`, { departure: addDays(today, 6), adults: 3 }).expect(200)).body;
    expect(moved).toMatchObject({ departure: addDays(today, 6), adults: 3, nights: 3 });
  });

  it('calendar and list endpoints return bookings in range', async () => {
    await book(reception, { rooms: [{ roomTypeId: deluxe.id, roomId: rooms['101'] }] }).expect(201);
    const cal = await get(reception, `/calendar?from=${today}&to=${addDays(today, 14)}`).expect(200);
    expect(cal.body.rooms).toHaveLength(3);
    expect(cal.body.bookings[0]).toMatchObject({ roomId: rooms['101'], guestName: 'Anna Schmidt', status: 'confirmed' });
    const found = await get(reception, '/reservations?q=anna').expect(200);
    expect(found.body).toHaveLength(1);
    const guests = await get(reception, '/guests?q=schmidt').expect(200);
    expect(guests.body[0]).toMatchObject({ fullName: 'Anna Schmidt', stayCount: 1 });
    await get(owner, `/calendar?from=${today}&to=${addDays(today, 200)}`).expect(400);
  });

  it('waiters cannot see reservations', async () => {
    const w = await createUser('waiter');
    const t = (await login(app, w.username, w.password)).accessToken;
    await get(t, '/reservations').expect(403);
    await get(t, '/front-desk').expect(403);
  });
});
