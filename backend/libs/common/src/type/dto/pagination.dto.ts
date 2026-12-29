import { ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import { IsInt, IsOptional, Max, Min } from 'class-validator';
import { GLOBAL_CONSTANTS } from '../../constants/global';

export class PaginationQueryDto {
  @ApiPropertyOptional({ default: GLOBAL_CONSTANTS.DEFAULT_PAGE_NUMBER, minimum: 1 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  current_page: number = GLOBAL_CONSTANTS.DEFAULT_PAGE_NUMBER;

  @ApiPropertyOptional({
    default: GLOBAL_CONSTANTS.DEFAULT_PAGE_LIMIT,
    minimum: 1,
    maximum: GLOBAL_CONSTANTS.MAX_PAGE_LIMIT,
  })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(GLOBAL_CONSTANTS.MAX_PAGE_LIMIT)
  per_page: number = GLOBAL_CONSTANTS.DEFAULT_PAGE_LIMIT;

  get skip(): number {
    return (this.current_page - 1) * this.per_page;
  }
}
