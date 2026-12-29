import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { productsDbConfig } from './db/postgres';

// The app never changes the schema: migrations run in the separate migrate container (db/migrate.ts).
@Module({
  imports: [
    TypeOrmModule.forRootAsync({
      useFactory: () => ({ ...productsDbConfig(), migrationsRun: false, autoLoadEntities: true }),
    }),
  ],
})
export class DatabaseModule {}
