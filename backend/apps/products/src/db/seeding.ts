import { join } from 'node:path';
import { DataSource } from 'typeorm';
import { productsDbConfig } from './postgres';

const ext = __filename.endsWith('.ts') ? 'ts' : 'js';

// Reference / demo data, tracked separately from schema changes so it can be re-run or skipped.
const seedingDataSource = new DataSource({
  ...productsDbConfig(),
  migrations: [join(__dirname, 'seeding', `*.${ext}`)],
  migrationsTableName: 'schema_seeds',
});

export default seedingDataSource;
