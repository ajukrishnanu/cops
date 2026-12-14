import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { PostgresConnectionOptions } from 'typeorm/driver/postgres/PostgresConnectionOptions';
import { SnakeNamingStrategy } from 'typeorm-naming-strategies';

const RDS_CA_PATH = '/app/certs/rds-global-bundle.pem';

function sslOptions(enabled: boolean): PostgresConnectionOptions['ssl'] {
  if (!enabled) return false;
  if (existsSync(RDS_CA_PATH)) {
    return { ca: readFileSync(RDS_CA_PATH, 'utf8'), rejectUnauthorized: true };
  }
  return { rejectUnauthorized: false };
}

// Shared by the Nest app (DatabaseModule), the migrate runner and the TypeORM CLI (libs/*.ts).
// Uses relative imports only, so the CLI works without path mapping.
export function buildDbConfig(env: NodeJS.ProcessEnv = process.env): PostgresConnectionOptions {
  return {
    type: 'postgres',
    host: env.DB_HOST,
    port: Number(env.DB_PORT ?? 5432),
    database: env.DB_NAME,
    username: env.DB_USER,
    password: env.DB_PASSWORD,
    ssl: sslOptions(env.DB_SSL === 'true'),
    entities: [join(__dirname, '..', 'modules', '**', '*.entity.{js,ts}')],
    namingStrategy: new SnakeNamingStrategy(),
    synchronize: false,
    logging: ['error', 'warn', 'migration'],
    extra: {
      max: Number(env.DB_POOL_MAX ?? 10),
      connectionTimeoutMillis: 5_000,
      idleTimeoutMillis: 30_000,
      application_name: 'cops-api',
    },
  };
}
