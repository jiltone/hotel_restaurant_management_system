/**
 * Seeds the first owner account and default settings. Safe to re-run:
 * existing users and settings are never overwritten.
 * Devices are not seeded — each terminal registers itself on its first password login.
 */
import 'dotenv/config';
import { PrismaClient, Prisma } from '@prisma/client';
import * as argon2 from 'argon2';
import { randomUUID } from 'node:crypto';
import { DEFAULT_SETTINGS } from '@tev/shared';

const prisma = new PrismaClient();

async function main() {
  const username = (process.env.SEED_OWNER_USERNAME || 'owner').toLowerCase();
  const password = process.env.SEED_OWNER_PASSWORD;

  for (const [key, value] of Object.entries(DEFAULT_SETTINGS)) {
    await prisma.setting.upsert({
      where: { key },
      create: { key, value: value as Prisma.InputJsonValue },
      update: {},
    });
  }
  console.log(`Settings: ${Object.keys(DEFAULT_SETTINGS).length} defaults ensured`);

  const existing = await prisma.user.findUnique({ where: { username } });
  if (existing) {
    console.log(`Owner "${username}" already exists — left unchanged`);
    return;
  }
  if (!password || password.length < 8) {
    throw new Error('Set SEED_OWNER_PASSWORD (min 8 chars) in apps/api/.env before seeding');
  }
  await prisma.user.create({
    data: {
      id: randomUUID(),
      username,
      passwordHash: await argon2.hash(password, { type: argon2.argon2id }),
      role: 'owner',
    },
  });
  console.log(`Owner "${username}" created`);
}

main()
  .catch((e) => {
    console.error(e);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
