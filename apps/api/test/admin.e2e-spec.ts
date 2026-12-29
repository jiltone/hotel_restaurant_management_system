import { INestApplication } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { AddressInfo } from 'node:net';
import { io, Socket } from 'socket.io-client';
import request from 'supertest';
import { EVENTS, RealtimeEvent } from '@tev/shared';
import { createUser, login, prisma, resetDb, startApp } from './helpers';

describe('Admin endpoints', () => {
  let app: INestApplication;
  let http: ReturnType<INestApplication['getHttpServer']>;
  let ownerToken: string;

  beforeAll(async () => {
    app = await startApp();
    http = app.getHttpServer();
  });
  beforeEach(async () => {
    await resetDb();
    const owner = await createUser('owner');
    ownerToken = (await login(app, owner.username, owner.password)).accessToken;
  });
  afterAll(async () => {
    await app.close();
    await prisma.$disconnect();
  });

  const auth = (t: string) => ({ Authorization: `Bearer ${t}` });

  it('role guard: waiter gets 403 on /users, owner gets 200', async () => {
    const waiter = await createUser('waiter');
    const waiterToken = (await login(app, waiter.username, waiter.password)).accessToken;
    await request(http).get('/v1/users').set(auth(waiterToken)).expect(403);
    const res = await request(http).get('/v1/users').set(auth(ownerToken)).expect(200);
    expect(res.body.length).toBe(2);
    expect(res.body[0]).not.toHaveProperty('passwordHash');
  });

  it('owner creates a user; duplicate usernames conflict; changes are audited', async () => {
    const body = { username: 'Nimal', password: 'reception-pass-1', role: 'reception', pin: '1234' };
    const created = await request(http).post('/v1/users').set(auth(ownerToken)).send(body).expect(201);
    expect(created.body).toMatchObject({ username: 'nimal', role: 'reception', hasPin: true, isActive: true });

    await request(http).post('/v1/users').set(auth(ownerToken)).send(body).expect(409);

    const log = await prisma.auditLog.findFirstOrThrow({ where: { action: 'user.create' } });
    expect(log.entityId).toBe(created.body.id);
    expect(JSON.stringify(log.after)).not.toContain('reception-pass-1');
  });

  it('owner cannot deactivate themselves', async () => {
    const me = await request(http).get('/v1/auth/me').set(auth(ownerToken)).expect(200);
    await request(http).patch(`/v1/users/${me.body.id}`).set(auth(ownerToken)).send({ isActive: false }).expect(400);
  });

  it('deactivating a user ends their session', async () => {
    const r = await createUser('reception');
    const s = await login(app, r.username, r.password);
    await request(http).patch(`/v1/users/${r.user.id}`).set(auth(ownerToken)).send({ isActive: false }).expect(200);
    await request(http).get('/v1/auth/me').set(auth(s.accessToken)).expect(401);
    await request(http).post('/v1/auth/refresh').send({ refreshToken: s.refreshToken }).expect(401);
  });

  it('Idempotency-Key replay returns the same response and creates no second row', async () => {
    const key = randomUUID();
    const body = { fullName: 'Kamala Perera', position: 'Cook', monthlySalary: 65000 };
    const first = await request(http).post('/v1/staff').set(auth(ownerToken)).set('Idempotency-Key', key).send(body).expect(201);
    const replay = await request(http).post('/v1/staff').set(auth(ownerToken)).set('Idempotency-Key', key).send(body).expect(201);
    expect(replay.headers['idempotent-replay']).toBe('true');
    expect(replay.body).toEqual(first.body);
    expect(await prisma.staff.count()).toBe(1);
  });

  it('settings: anyone signed in can read; only owner can write; validation applies', async () => {
    const waiter = await createUser('waiter');
    const waiterToken = (await login(app, waiter.username, waiter.password)).accessToken;
    const s = await request(http).get('/v1/settings').set(auth(waiterToken)).expect(200);
    expect(s.body.timezone).toBe('Asia/Colombo');
    await request(http).patch('/v1/settings').set(auth(waiterToken)).send({ vat_pct: 18 }).expect(403);
    await request(http).patch('/v1/settings').set(auth(ownerToken)).send({ vat_pct: 180 }).expect(400);
    await request(http).patch('/v1/settings').set(auth(ownerToken)).send({ not_a_setting: 1 }).expect(400);
  });

  it('settings PATCH writes an audit row and emits settings.updated over WebSocket', async () => {
    const port = (http.address() as AddressInfo).port;
    const socket: Socket = io(`http://localhost:${port}/v1/ws`, { auth: { token: ownerToken }, transports: ['websocket'] });
    await new Promise<void>((resolve, reject) => {
      socket.once('ready', () => resolve());
      socket.once('unauthorized', () => reject(new Error('socket unauthorized')));
      socket.once('connect_error', reject);
    });
    const received = new Promise<RealtimeEvent>((resolve) => socket.once('event', resolve));

    const res = await request(http).patch('/v1/settings').set(auth(ownerToken)).send({ vat_pct: 18, service_charge_pct: 10 }).expect(200);
    expect(res.body.vat_pct).toBe(18);

    const event = await received;
    expect(event.type).toBe(EVENTS.settingsUpdated);
    expect((event.data as { vat_pct: number }).vat_pct).toBe(18);
    socket.disconnect();

    const log = await prisma.auditLog.findFirstOrThrow({ where: { action: 'settings.update' } });
    expect(log.after).toMatchObject({ vat_pct: 18 });
    expect(log.before).toMatchObject({ vat_pct: 0 });

    const list = await request(http).get('/v1/audit-log?entity=settings').set(auth(ownerToken)).expect(200);
    expect(list.body.items[0].action).toBe('settings.update');
  });

  it('WebSocket rejects connections without a valid token', async () => {
    const port = (http.address() as AddressInfo).port;
    const socket = io(`http://localhost:${port}/v1/ws`, { auth: { token: 'bad' }, transports: ['websocket'] });
    await new Promise<void>((resolve) => socket.once('unauthorized', () => resolve()));
    socket.disconnect();
  });

  it('staff: non-managers only see their own record', async () => {
    const created = await request(http).post('/v1/staff').set(auth(ownerToken)).send({ fullName: 'Sunil' }).expect(201);
    await request(http).post('/v1/staff').set(auth(ownerToken)).send({ fullName: 'Other' }).expect(201);
    const r = await createUser('reception');
    await prisma.user.update({ where: { id: r.user.id }, data: { staffId: created.body.id } });
    const t = (await login(app, r.username, r.password)).accessToken;
    const list = await request(http).get('/v1/staff').set(auth(t)).expect(200);
    expect(list.body.map((s: { fullName: string }) => s.fullName)).toEqual(['Sunil']);
    await request(http).post('/v1/staff').set(auth(t)).send({ fullName: 'Nope' }).expect(403);
  });

  it('health is public', async () => {
    const res = await request(http).get('/v1/health').expect(200);
    expect(res.body).toMatchObject({ status: 'ok', db: 'ok' });
  });
});
