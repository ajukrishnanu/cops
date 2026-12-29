import { join } from 'node:path';
import { buildPostgresConfig } from '@cops/common/database/postgres.config';

// This service's Postgres settings: only its own entities.
export const productsDbConfig = () =>
  buildPostgresConfig({
    applicationName: 'cops-products',
    entities: [join(__dirname, '..', '**', '*.entity.{js,ts}')],
  });
