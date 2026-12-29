import { ApiProperty } from '@nestjs/swagger';
import type { Product } from '../product.entity';

// What the API returns. Keeps the response independent of the table layout.
export class ProductDto {
  @ApiProperty({ example: '1' })
  id: string;

  @ApiProperty({ example: 'KB-001' })
  sku: string;

  @ApiProperty({ example: 'Mechanical Keyboard' })
  name: string;

  @ApiProperty({ example: 4999, description: 'Price in cents' })
  priceCents: number;

  @ApiProperty({ example: 25 })
  stock: number;

  static fromEntity(p: Product): ProductDto {
    return { id: p.id, sku: p.sku, name: p.name, priceCents: p.priceCents, stock: p.stock };
  }
}
