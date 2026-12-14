import { Controller, Get, VERSION_NEUTRAL } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { HealthCheck, HealthCheckService } from '@nestjs/terminus';
import { RawResponse } from '../../services/responseHandler.service';
import {
  AppInfoIndicator,
  DatabaseHealthIndicator,
  RedisHealthIndicator,
} from './health.indicators';

// Unversioned (/api/health) and not wrapped in the response envelope:
// the ALB, Docker HEALTHCHECK and monitors read these directly.
@ApiTags('health')
@RawResponse()
@Controller({ path: 'health', version: VERSION_NEUTRAL })
export class HealthController {
  constructor(
    private readonly health: HealthCheckService,
    private readonly app: AppInfoIndicator,
    private readonly db: DatabaseHealthIndicator,
    private readonly redis: RedisHealthIndicator,
  ) {}

  // Liveness: the process answers HTTP. Used by the ALB and container health checks.
  @Get('live')
  live() {
    return { status: 'ok' };
  }

  // Readiness / diagnostics: dependencies reachable. 503 with details when one is down.
  @Get()
  @HealthCheck()
  ready() {
    return this.health.check([
      () => this.app.check('api'),
      () => this.db.check('database'),
      () => this.redis.check('redis'),
    ]);
  }
}
