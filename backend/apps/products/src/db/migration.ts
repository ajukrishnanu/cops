import { join } from 'node:path';
import { DataSource } from 'typeorm';
import { productsDbConfig } from './postgres';

// .ts when run through ts-node (TypeORM CLI), .js when run from dist/ (migrate container).
const ext = __filename.endsWith('.ts') ? 'ts' : 'js';

// Schema changes. Used by `npm run migration:*` and by db/migrate.ts.
const migrationDataSource = new DataSource({
  ...productsDbConfig(),
  migrations: [join(__dirname, 'migration', `*.${ext}`)],
  migrationsTableName: 'schema_migrations',
});

export default migrationDataSource;
