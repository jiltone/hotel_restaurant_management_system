import 'dotenv/config';
import { execSync } from 'node:child_process';
import { resolve } from 'node:path';

/** Apply migrations to the test database once per run. Tests truncate data themselves. */
export default async function globalSetup() {
  const url = process.env.TEST_DATABASE_URL;
  if (!url) throw new Error('TEST_DATABASE_URL is not set');
  execSync('npx prisma migrate deploy', {
    cwd: resolve(__dirname, '..'),
    env: { ...process.env, DATABASE_URL: url },
    stdio: 'pipe',
  });
}
