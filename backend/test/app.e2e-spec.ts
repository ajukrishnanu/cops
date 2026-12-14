import { Module } from '@nestjs/common';
import { APP_GUARD } from '@nestjs/core';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { ServerConfigService } from '../src/configs/server.config';
import { RolesGuard } from '../src/guards/role/roles.guard';
import { RequestIdMiddleware } from '../src/middlewares/requestId.middleware';
import { CoreModule } from '../src/modules/core/core.module';
import { ProductsController } from '../src/modules/products/products.controller';
import { ProductsService } from '../src/modules/products/products.service';
import type { MiddlewareConsumer, NestModule } from '@nestjs/common';

// Runs real HTTP requests through the full pipeline (middleware, guard, pipe, interceptors, filter)
// with the database replaced by a fake service, so it needs no Postgres or Redis.
const fakeProducts = {
  findAll: jest.fn(() =>
    Promise.resolve({
      data: [{ id: '1', sku: 'KB-001', name: 'Keyboard', priceCents: 4999, stock: 25 }],
      count: 1,
    }),
  ),
};

@Module({
  imports: [CoreModule],
  controllers: [ProductsController],
  providers: [
    { provide: ProductsService, useValue: fakeProducts },
    { provide: APP_GUARD, useClass: RolesGuard },
  ],
})
class TestAppModule implements NestModule {
  configure(consumer: MiddlewareConsumer) {
    consumer.apply(RequestIdMiddleware).forRoutes('*path');
  }
}

describe('HTTP pipeline (e2e)', () => {
  let app: NestExpressApplication;

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({ imports: [TestAppModule] }).compile();
    app = moduleRef.createNestApplication<NestExpressApplication>();
    app.get(ServerConfigService).applyHttpPipeline(app);
    await app.init();
  });

  afterAll(async () => {
    await app.close();
  });

  it('wraps data in the success envelope with pagination meta', async () => {
    const res = await request(app.getHttpServer()).get('/api/v1/products').expect(200);
    expect(res.body).toEqual({
      success: true,
      data: [{ id: '1', sku: 'KB-001', name: 'Keyboard', priceCents: 4999, stock: 25 }],
      meta: { count: 1, current_page: 1, per_page: 10, total_pages: 1 },
    });
  });

  it('returns 422 with a flat error list for invalid query params', async () => {
    const res = await request(app.getHttpServer())
      .get('/api/v1/products?per_page=500&evil=1')
      .expect(422);
    expect(res.body.success).toBe(false);
    expect(res.body.errorDetail.errors).toEqual(
      expect.arrayContaining([
        'property evil should not exist',
        'per_page must not be greater than 100',
      ]),
    );
  });

  it('returns the error envelope for unknown routes', async () => {
    const res = await request(app.getHttpServer()).get('/api/v1/nope').expect(404);
    expect(res.body).toMatchObject({ success: false, message: 'Cannot GET /api/v1/nope' });
  });

  it('adds a request id and security headers', async () => {
    const res = await request(app.getHttpServer())
      .get('/api/v1/products')
      .set('X-Request-Id', 'test-request-0001')
      .expect(200);
    expect(res.headers['x-request-id']).toBe('test-request-0001');
    expect(res.headers['content-security-policy']).toContain("default-src 'none'");
    expect(res.headers['cache-control']).toBe('no-store');
    expect(res.headers['x-powered-by']).toBeUndefined();
  });
});
