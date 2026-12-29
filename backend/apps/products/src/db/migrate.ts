import { runMigrate } from '@cops/common/database/migrate-runner';
import migrationDataSource from './migration';
import seedingDataSource from './seeding';

// Entry point of the products migrate container.
runMigrate({
  service: 'cops-products-migrate',
  lockId: 727_001,
  migrations: migrationDataSource,
  seeds: seedingDataSource,
});
