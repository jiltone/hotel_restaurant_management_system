import { INestApplication } from '@nestjs/common';
import { PrismaClient } from '@prisma/client';
import * as argon2 from 'argon2';
import { randomUUID } from 'node:crypto';
import request from 'supertest';
import type { TokenPair, UserRole } from '@tev/shared';
import { createApp } from '../src/app.factory';

export const prisma = new PrismaClient();

export async function startApp(): Promise<INestApplication> {
  const app = await createApp();
  await app.init();
  await app.listen(0); // a real port so socket.io clients can connect
  return app;
}

/** Remove all rows from every table (keeps the schema and migrations table). */
export async function resetDb() {
  const tables = await prisma.$queryRaw<{ tablename: string }[]>`
    SELECT tablename FROM pg_tables WHERE schemaname = current_schema() AND tablename <> '_prisma_migrations'`;
  const list = tables.map((t) => `"${t.tablename}"`).join(', ');
  await prisma.$executeRawUnsafe(`TRUNCATE ${list} RESTART IDENTITY CASCADE`);
}

export async function createUser(role: UserRole, opts: { username?: string; password?: string; pin?: string } = {}) {
  const username = opts.username ?? `${role}_${randomUUID().slice(0, 8)}`;
  const password = opts.password ?? 'correct-horse-battery';
  const user = await prisma.user.create({
    data: {
      id: randomUUID(),
      username,
      role,
      passwordHash: await argon2.hash(password, { type: argon2.argon2id }),
      pinHash: opts.pin ? await argon2.hash(opts.pin, { type: argon2.argon2id }) : null,
    },
  });
  return { user, username, password };
}

export async function login(app: INestApplication, username: string, password: string, deviceId = randomUUID()) {
  const res = await request(app.getHttpServer())
    .post('/v1/auth/login')
    .send({ username, password, deviceId, deviceName: 'Test terminal' });
  if (res.status !== 200) throw new Error(`login failed: ${res.status} ${JSON.stringify(res.body)}`);
  return { ...(res.body as TokenPair), deviceId };
}
