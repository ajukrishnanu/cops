import { join } from 'node:path';
import { DataSource } from 'typeorm';
import { buildDbConfig } from '../configs/db.config';

// .ts when run through ts-node (TypeORM CLI), .js when run from dist/ (migrate container).
const ext = __filename.endsWith('.ts') ? 'ts' : 'js';

// Schema changes. Used by `npm run migration:*` and by libs/migrate.ts.
const migrationDataSource = new DataSource({
  ...buildDbConfig(),
  migrations: [join(__dirname, 'migration', `*.${ext}`)],
  migrationsTableName: 'schema_migrations',
});

export default migrationDataSource;
