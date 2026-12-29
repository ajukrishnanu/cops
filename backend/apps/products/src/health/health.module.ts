import { Module } from '@nestjs/common';
import { TerminusModule } from '@nestjs/terminus';
import { AppInfoIndicator, DatabaseHealthIndicator, RedisHealthIndicator } from '@cops/common';
import { HealthController } from './health.controller';

@Module({
  imports: [TerminusModule.forRoot({ logger: false })],
  controllers: [HealthController],
  providers: [AppInfoIndicator, DatabaseHealthIndicator, RedisHealthIndicator],
})
export class HealthModule {}
