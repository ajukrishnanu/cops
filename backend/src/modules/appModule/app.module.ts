import { MiddlewareConsumer, Module, NestModule } from '@nestjs/common';
import { APP_GUARD } from '@nestjs/core';
import { RolesGuard } from '../../guards/role/roles.guard';
import { RequestIdMiddleware } from '../../middlewares/requestId.middleware';
import { CoreModule } from '../core/core.module';
import { DatabaseModule } from '../database/database.module';
import { HealthModule } from '../health/health.module';
import { ProductsModule } from '../products/products.module';
import { RedisModule } from '../redis/redis.module';

@Module({
  imports: [CoreModule, DatabaseModule, RedisModule, HealthModule, ProductsModule],
  providers: [{ provide: APP_GUARD, useClass: RolesGuard }],
})
export class AppModule implements NestModule {
  configure(consumer: MiddlewareConsumer) {
    consumer.apply(RequestIdMiddleware).forRoutes('*path');
  }
}
