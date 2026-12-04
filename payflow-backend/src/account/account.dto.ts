import { ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import { IsIn, IsInt, IsOptional, Max, Min } from 'class-validator';

export const TRANSACTION_TYPES = [
  'ALLOCATION',
  'CASH_IN',
  'SEND_MONEY',
  'PAYMENT',
  'CASH_OUT',
] as const;

export type TransactionType = (typeof TRANSACTION_TYPES)[number];

/** GET /transactions query. SRS 5.3: page from 1, size 1-100, default 20. */
export class ListTransactionsQueryDto {
  @ApiPropertyOptional({ minimum: 1, default: 1 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  page = 1;

  @ApiPropertyOptional({ minimum: 1, maximum: 100, default: 20 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(100)
  size = 20;

  @ApiPropertyOptional({ enum: TRANSACTION_TYPES })
  @IsOptional()
  @IsIn(TRANSACTION_TYPES)
  type?: TransactionType;
}
