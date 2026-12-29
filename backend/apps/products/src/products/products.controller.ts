import { Controller, Get, Query } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { PaginationQueryDto } from '@cops/common';
import { ProductsService } from './products.service';

// GET /api/v1/products?current_page=1&per_page=10
@ApiTags('products')
@Controller('products')
export class ProductsController {
  constructor(private readonly productsService: ProductsService) {}

  @Get()
  findAll(@Query() page: PaginationQueryDto) {
    return this.productsService.findAll(page);
  }
}
