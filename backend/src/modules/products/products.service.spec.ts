import { Test } from '@nestjs/testing';
import { getRepositoryToken } from '@nestjs/typeorm';
import { plainToInstance } from 'class-transformer';
import { PaginationQueryDto } from '../../type/dto/pagination.dto';
import { Product } from './product.entity';
import { ProductsService } from './products.service';

describe('ProductsService', () => {
  const row: Product = {
    id: '1',
    sku: 'KB-001',
    name: 'Mechanical Keyboard',
    priceCents: 4999,
    stock: 25,
    createdAt: new Date(),
  };
  const repo = { findAndCount: jest.fn() };
  let service: ProductsService;

  beforeEach(async () => {
    repo.findAndCount.mockResolvedValue([[row], 21]);
    const moduleRef = await Test.createTestingModule({
      providers: [ProductsService, { provide: getRepositoryToken(Product), useValue: repo }],
    }).compile();
    service = moduleRef.get(ProductsService);
  });

  it('pages through products and hides internal columns', async () => {
    const page = plainToInstance(
      PaginationQueryDto,
      { current_page: '3', per_page: '10' },
      {
        enableImplicitConversion: true,
      },
    );

    const result = await service.findAll(page);

    expect(repo.findAndCount).toHaveBeenCalledWith({ order: { id: 'ASC' }, skip: 20, take: 10 });
    expect(result).toEqual({
      data: [{ id: '1', sku: 'KB-001', name: 'Mechanical Keyboard', priceCents: 4999, stock: 25 }],
      count: 21,
    });
  });
});
