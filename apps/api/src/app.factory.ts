import { INestApplication } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { AppModule } from './app.module';
import { AllExceptionsFilter } from './common/all-exceptions.filter';
import { config } from './config';

// Prisma returns BigInt for change_no / audit ids; serialise them as strings.
(BigInt.prototype as unknown as { toJSON: () => string }).toJSON = function (this: bigint) {
  return this.toString();
};

export async function createApp(): Promise<INestApplication> {
  const quiet = process.env.NODE_ENV === 'test';
  const app = await NestFactory.create(AppModule, { logger: quiet ? ['error', 'warn'] : ['error', 'warn', 'log'] });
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
