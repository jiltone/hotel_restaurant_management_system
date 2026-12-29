import { INestApplication } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import request from 'supertest';
import { createUser, login, prisma, resetDb, startApp } from './helpers';

describe('Auth', () => {
  let app: INestApplication;
  let http: ReturnType<INestApplication['getHttpServer']>;

  beforeAll(async () => {
    app = await startApp();
    http = app.getHttpServer();
  });
  beforeEach(resetDb);
  afterAll(async () => {
    await app.close();
    await prisma.$disconnect();
  });

  it('logs in with valid credentials and registers the device', async () => {
    const { username, password } = await createUser('reception');
    const deviceId = randomUUID();
    const res = await request(http)
      .post('/v1/auth/login')
      .send({ username, password, deviceId, deviceName: 'Front desk' })
      .expect(200);
    expect(res.body.accessToken).toBeTruthy();
    expect(res.body.refreshToken).toBeTruthy();
    expect(res.body.user).toMatchObject({ username, role: 'reception' });
    const device = await prisma.device.findUnique({ where: { id: deviceId } });
    expect(device?.name).toBe('Front desk');

    const me = await request(http).get('/v1/auth/me').set('Authorization', `Bearer ${res.body.accessToken}`).expect(200);
    expect(me.body.username).toBe(username);
  });

  it('rejects a wrong password, unknown user and inactive user with the same 401', async () => {
    const { username, user } = await createUser('waiter');
    const deviceId = randomUUID();
    const wrong = await request(http).post('/v1/auth/login').send({ username, password: 'nope-nope', deviceId });
    const unknown = await request(http).post('/v1/auth/login').send({ username: 'ghost', password: 'nope-nope', deviceId });
    expect(wrong.status).toBe(401);
    expect(unknown.status).toBe(401);
    expect(wrong.body.message).toBe(unknown.body.message);

    await prisma.user.update({ where: { id: user.id }, data: { isActive: false } });
    await request(http).post('/v1/auth/login').send({ username, password: 'correct-horse-battery', deviceId }).expect(401);
  });

  it('rejects requests without a token and with a garbage token', async () => {
    await request(http).get('/v1/auth/me').expect(401);
    await request(http).get('/v1/auth/me').set('Authorization', 'Bearer abc.def.ghi').expect(401);
  });

  it('validates the request body', async () => {
    const res = await request(http).post('/v1/auth/login').send({ username: 'x' }).expect(400);
    expect(res.body).toMatchObject({ statusCode: 400, message: 'Validation failed' });
    expect(Array.isArray(res.body.details)).toBe(true);
  });

  it('rotates refresh tokens and revokes the family when an old token is reused', async () => {
    const { username, password } = await createUser('reception');
    const first = await login(app, username, password);

    const second = await request(http).post('/v1/auth/refresh').send({ refreshToken: first.refreshToken }).expect(200);
    expect(second.body.refreshToken).not.toBe(first.refreshToken);

    // Reusing the rotated token is treated as theft...
    await request(http).post('/v1/auth/refresh').send({ refreshToken: first.refreshToken }).expect(401);
    // ...and kills the newer token in the same family too.
    await request(http).post('/v1/auth/refresh').send({ refreshToken: second.body.refreshToken }).expect(401);
  });

  it('logout revokes the refresh token', async () => {
    const { username, password } = await createUser('reception');
    const s = await login(app, username, password);
    await request(http).post('/v1/auth/logout').send({ refreshToken: s.refreshToken }).expect(204);
    await request(http).post('/v1/auth/refresh').send({ refreshToken: s.refreshToken }).expect(401);
  });

  it('PIN login works only on a registered, non-revoked device', async () => {
    const owner = await createUser('owner');
    const waiter = await createUser('waiter', { pin: '4821' });

    // Unregistered device
    await request(http)
      .post('/v1/auth/pin')
      .send({ username: waiter.username, pin: '4821', deviceId: randomUUID() })
      .expect(403);

    // Register the terminal by a password login, then PIN-switch on it
    const ownerSession = await login(app, owner.username, owner.password);
    const ok = await request(http)
      .post('/v1/auth/pin')
      .send({ username: waiter.username, pin: '4821', deviceId: ownerSession.deviceId })
      .expect(200);
    expect(ok.body.user.role).toBe('waiter');

    await request(http)
      .post('/v1/auth/pin')
      .send({ username: waiter.username, pin: '0000', deviceId: ownerSession.deviceId })
      .expect(401);
  });

  it("a revoked device's access and refresh tokens stop working immediately", async () => {
    const owner = await createUser('owner');
    const reception = await createUser('reception');
    const ownerSession = await login(app, owner.username, owner.password);
    const terminal = await login(app, reception.username, reception.password);

    await request(http).get('/v1/auth/me').set('Authorization', `Bearer ${terminal.accessToken}`).expect(200);

    await request(http)
      .delete(`/v1/devices/${terminal.deviceId}`)
      .set('Authorization', `Bearer ${ownerSession.accessToken}`)
      .expect(200);

    await request(http).get('/v1/auth/me').set('Authorization', `Bearer ${terminal.accessToken}`).expect(401);
    await request(http).post('/v1/auth/refresh').send({ refreshToken: terminal.refreshToken }).expect(401);
    await request(http)
      .post('/v1/auth/login')
      .send({ username: reception.username, password: reception.password, deviceId: terminal.deviceId })
      .expect(403);
  });

  it('rate-limits login attempts', async () => {
    // AUTH_RATE_LIMIT is high in tests; just check the throttler headers are present.
    const res = await request(http).post('/v1/auth/login').send({ username: 'x', password: 'y', deviceId: randomUUID() });
    expect(res.headers['x-ratelimit-limit']).toBeDefined();
  });
});
