import { Logger } from '@nestjs/common';
import { createApp } from './app.factory';
import { config } from './config';

async function bootstrap() {
  const app = await createApp();
  await app.listen(config.port, '0.0.0.0');
  Logger.log(`API listening on http://localhost:${config.port}/v1`, 'Bootstrap');
}
void bootstrap();
