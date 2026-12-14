import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { buildDbConfig } from '../../configs/db.config';

// The app never changes the schema: migrations run in the separate migrate container (libs/migrate.ts).
@Module({
  imports: [
    TypeOrmModule.forRootAsync({
      useFactory: () => ({ ...buildDbConfig(), migrationsRun: false, autoLoadEntities: true }),
    }),
  ],
})
export class DatabaseModule {}
