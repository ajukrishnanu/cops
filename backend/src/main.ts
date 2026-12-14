import 'reflect-metadata';
import { NestFactory } from '@nestjs/core';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { ServerConfigService } from './configs/server.config';
import { AppModule } from './modules/appModule/app.module';

async function bootstrap(): Promise<void> {
  // bufferLogs: startup messages wait until the Winston logger is installed.
  const app = await NestFactory.create<NestExpressApplication>(AppModule, { bufferLogs: true });
  await app.get(ServerConfigService).configure(app);
}

void bootstrap();
