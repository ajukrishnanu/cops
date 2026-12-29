import { MiddlewareConsumer, Module, NestModule } from '@nestjs/common';
import { APP_GUARD } from '@nestjs/core';
import {
  CoreModule,
  DebugModule,
  RedisModule,
  RequestIdMiddleware,
  RolesGuard,
} from '@cops/common';
import { TelemetryModule } from '@cops/telemetry';
import { DatabaseModule } from './database.module';
import { HealthModule } from './health/health.module';
import { ProductsModule } from './products/products.module';

export const PRODUCTS_APP = { serviceName: 'cops-products', title: 'COPS Products API' };

@Module({
  imports: [
    CoreModule.forRoot(PRODUCTS_APP),
    TelemetryModule,
    DatabaseModule,
    RedisModule,
    HealthModule,
    ProductsModule,
    DebugModule,
  ],
  providers: [{ provide: APP_GUARD, useClass: RolesGuard }],
})
export class AppModule implements NestModule {
  configure(consumer: MiddlewareConsumer) {
    consumer.apply(RequestIdMiddleware).forRoutes('*path');
  }
}
