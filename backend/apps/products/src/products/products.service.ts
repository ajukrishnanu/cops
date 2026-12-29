import { Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import type { PaginationQueryDto, ServiceResult } from '@cops/common';
import { meter } from '@cops/telemetry/sdk';
import { ProductDto } from './dto/product.dto';
import { Product } from './product.entity';

// Custom business metric (shows up in Prometheus as products_listed_total). Auto-instrumentation already
// gives request rate/latency per route; this counts what the business cares about: product rows served.
const productsListed = meter('cops-products').createCounter('products.listed', {
  description: 'Product rows returned by GET /products',
});

@Injectable()
export class ProductsService {
  constructor(@InjectRepository(Product) private readonly products: Repository<Product>) {}

  async findAll(page: PaginationQueryDto): Promise<ServiceResult<ProductDto[]>> {
    const [rows, count] = await this.products.findAndCount({
      order: { id: 'ASC' },
      skip: page.skip,
      take: page.per_page,
    });
    productsListed.add(rows.length);
    return { data: rows.map(ProductDto.fromEntity), count };
  }
}
