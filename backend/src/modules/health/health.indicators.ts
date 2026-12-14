import { Inject, Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { HealthIndicatorService } from '@nestjs/terminus';
import type Redis from 'ioredis';
import { DataSource } from 'typeorm';
import type { EnvironmentVariables } from '../../configs/env.config';
import { REDIS_CLIENT } from '../redis/redis.module';

const errorText = (err: unknown) => (err instanceof Error ? err.message : String(err));

@Injectable()
export class DatabaseHealthIndicator {
  constructor(
    private readonly dataSource: DataSource,
    private readonly indicator: HealthIndicatorService,
  ) {}

  async check(key: string) {
    const result = this.indicator.check(key);
    try {
      const [row] = await this.dataSource.query<{ version: string; ssl: boolean | null }[]>(
        'SELECT version() AS version, (SELECT ssl FROM pg_stat_ssl WHERE pid = pg_backend_pid()) AS ssl',
      );
      return result.up({ version: row.version.split(' on ')[0], ssl: row.ssl === true });
    } catch (err) {
      return result.down({ message: errorText(err) });
    }
  }
}

@Injectable()
export class RedisHealthIndicator {
  constructor(
    @Inject(REDIS_CLIENT) private readonly redis: Redis,
    private readonly indicator: HealthIndicatorService,
  ) {}

  async check(key: string) {
    const result = this.indicator.check(key);
    try {
      const pong: string = await this.redis.ping();
      return pong === 'PONG' ? result.up() : result.down({ message: `unexpected reply ${pong}` });
    } catch (err) {
      return result.down({ message: errorText(err) });
    }
  }
}

@Injectable()
export class AppInfoIndicator {
  constructor(
    private readonly config: ConfigService<EnvironmentVariables, true>,
    private readonly indicator: HealthIndicatorService,
  ) {}

  check(key: string) {
    return this.indicator
      .check(key)
      .up({ version: this.config.get('APP_VERSION', { infer: true }) });
  }
}
