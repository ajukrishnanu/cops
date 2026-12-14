import { Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import type { PaginationQueryDto } from '../../type/dto/pagination.dto';
import type { ServiceResult } from '../../type/interfaces/common.interface';
import { ProductDto } from './dto/product.dto';
import { Product } from './product.entity';

@Injectable()
export class ProductsService {
  constructor(@InjectRepository(Product) private readonly products: Repository<Product>) {}

  async findAll(page: PaginationQueryDto): Promise<ServiceResult<ProductDto[]>> {
    const [rows, count] = await this.products.findAndCount({
      order: { id: 'ASC' },
      skip: page.skip,
      take: page.per_page,
    });
    return { data: rows.map(ProductDto.fromEntity), count };
  }
}
