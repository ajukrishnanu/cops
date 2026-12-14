import { Module } from '@nestjs/common';
import { TerminusModule } from '@nestjs/terminus';
import { HealthController } from './health.controller';
import {
  AppInfoIndicator,
  DatabaseHealthIndicator,
  RedisHealthIndicator,
} from './health.indicators';

@Module({
  imports: [TerminusModule.forRoot({ logger: false })],
  controllers: [HealthController],
  providers: [AppInfoIndicator, DatabaseHealthIndicator, RedisHealthIndicator],
})
export class HealthModule {}
