import * as winston from 'winston';
import { DataSource, type QueryRunner } from 'typeorm';
import { buildWinstonOptions } from '../configs/winston.config';
import { buildPostgresConfig } from './postgres.config';

// Shared body of every Postgres service's migrate container (docker compose and the ECS init container):
//   1. take a Postgres advisory lock so two starting tasks never migrate at once
//   2. run schema migrations, then seeds (SEED_ENABLED=false skips seeds)
//   3. create/update the least-privilege role the API connects as (APP_DB_USER / APP_DB_PASSWORD)

const ROLE_NAME = /^[a-z_][a-z0-9_]{0,62}$/;

export interface MigrateOptions {
  // Used in log lines, e.g. "cops-products-migrate".
  service: string;
  // Different services use different lock ids, so they never wait on each other.
  lockId: number;
  migrations: DataSource;
  seeds?: DataSource;
}

let logger: winston.Logger = winston.createLogger({ silent: true });

async function run(name: string, ds: DataSource): Promise<void> {
  await ds.initialize();
  try {
    const applied = await ds.runMigrations({ transaction: 'each' });
    logger.info(applied.length ? `${name} applied` : `${name} already up to date`, {
      applied: applied.map((m) => m.name),
    });
  } finally {
    await ds.destroy();
  }
}

// format('%I', ...) quotes identifiers and '%L' quotes literals inside Postgres itself, so the role name and
// password are never pasted into SQL by JavaScript. Statements like CREATE ROLE cannot use $1 parameters directly.
async function exec(qr: QueryRunner, template: string, ...args: string[]): Promise<void> {
  const params = args.map((_, i) => `$${i + 1}::text`).join(', ');
  const [{ sql }] = await qr.query(`SELECT format('${template}', ${params}) AS sql`, args);
  await qr.query(sql);
}

async function ensureAppRole(qr: QueryRunner): Promise<void> {
  const user = process.env.APP_DB_USER;
  const password = process.env.APP_DB_PASSWORD;
  const db = process.env.DB_NAME;
  if (!user || !password || !db) {
    logger.info('APP_DB_USER / APP_DB_PASSWORD not set: skipping app role');
    return;
  }
  if (!ROLE_NAME.test(user)) throw new Error(`invalid APP_DB_USER "${user}"`);

  const [{ exists }] = await qr.query(
    'SELECT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = $1) AS exists',
    [user],
  );
  await exec(
    qr,
    exists ? 'ALTER ROLE %I WITH LOGIN PASSWORD %L' : 'CREATE ROLE %I WITH LOGIN PASSWORD %L',
    user,
    password,
  );
  await exec(qr, 'GRANT CONNECT ON DATABASE %I TO %I', db, user);
  await exec(qr, 'GRANT USAGE ON SCHEMA public TO %I', user);
  await exec(qr, 'GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO %I', user);
  await exec(qr, 'GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO %I', user);
  await exec(
    qr,
    'ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO %I',
    user,
  );
  await exec(
    qr,
    'ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT USAGE, SELECT ON SEQUENCES TO %I',
    user,
  );
  logger.info(`app role ${exists ? 'updated' : 'created'}`, { role: user });
}

async function migrate(opts: MigrateOptions): Promise<void> {
  // A separate connection holds the lock for the whole run (advisory locks belong to a session).
  const lock = new DataSource({ ...buildPostgresConfig({ applicationName: opts.service }) });
  await lock.initialize();
  const qr = lock.createQueryRunner();
  await qr.connect();
  try {
    logger.info('waiting for migration lock');
    await qr.query('SELECT pg_advisory_lock($1)', [opts.lockId]);

    await run('migrations', opts.migrations);
    if (opts.seeds && process.env.SEED_ENABLED !== 'false') await run('seeds', opts.seeds);
    await ensureAppRole(qr);
  } finally {
    await qr.query('SELECT pg_advisory_unlock($1)', [opts.lockId]).catch(() => undefined);
    await qr.release();
    await lock.destroy();
  }
}

// Call from the service's db/migrate.ts entry point. Exits the process when done.
export function runMigrate(opts: MigrateOptions): void {
  logger = winston.createLogger(
    buildWinstonOptions({
      level: 'info',
      json: process.env.LOG_FORMAT === 'json',
      toFile: false,
      service: opts.service,
    }),
  );
  migrate(opts)
    .then(() => logger.on('finish', () => process.exit(0)).end())
    .catch((err: unknown) => {
      logger.error('migrate failed', { error: err instanceof Error ? err.stack : String(err) });
      logger.on('finish', () => process.exit(1)).end();
    });
}
