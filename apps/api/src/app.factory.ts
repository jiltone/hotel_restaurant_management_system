import { INestApplication } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { AppModule } from './app.module';
import { AllExceptionsFilter } from './common/all-exceptions.filter';
import { config } from './config';

// Prisma returns BigInt for change_no / audit ids; serialise them as strings.
(BigInt.prototype as unknown as { toJSON: () => string }).toJSON = function (this: bigint) {
  return this.toString();
};

export async function createApp(): Promise<INestApplication> {
  const quiet = process.env.NODE_ENV === 'test';
  const app = await NestFactory.create<NestExpressApplication>(AppModule, { logger: quiet ? ['error', 'warn'] : ['error', 'warn', 'log'] });
  // Menu photos are sent as base64 JSON (up to ~1.4 MB); the default limit is 100 kB.
  app.useBodyParser('json', { limit: '2mb' });
  app.setGlobalPrefix('v1');
  app.useGlobalFilters(new AllExceptionsFilter());
  app.enableCors({
    origin: config.corsOrigins.length ? config.corsOrigins : false,
    allowedHeaders: ['Authorization', 'Content-Type', 'Idempotency-Key'],
    exposedHeaders: ['Idempotent-Replay'],
  });
  app.enableShutdownHooks();
  return app;
}
