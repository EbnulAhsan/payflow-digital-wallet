import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform, Type } from 'class-transformer';
import {
  Allow,
  IsInt,
  IsOptional,
  IsString,
  Matches,
  Max,
  MaxLength,
  Min,
  MinLength,
} from 'class-validator';

const trim = ({ value }: { value: unknown }) =>
  typeof value === 'string' ? value.trim() : value;
// An empty search (e.g. "?q=") means no search.
const trimOrDrop = ({ value }: { value: unknown }) => {
  const trimmed = trim({ value });
  return trimmed === '' ? undefined : trimmed;
};

const USER_ID = /^[1-9]\d{0,18}$/;
const DATE = /^\d{4}-\d{2}-\d{2}$/;

/** POST /admin/allocations (FR-ADM-05). */
export class CreateAllocationDto {
  @ApiProperty({ example: '2', description: 'The agent user ID' })
  @Transform(trim)
  @IsString()
  @Matches(USER_ID)
  agentId!: string;

  // Checked by parseAmount() so it can answer 422 AMOUNT_INVALID (SRS 5.3).
  // FR-TXN-07: allocations are exempt from the 10.00-25,000.00 limits.
  @ApiProperty({ example: '100000.00', description: 'Decimal string' })
  @Allow()
  amount!: unknown;

  @ApiProperty({ example: 'Opening float', minLength: 1, maxLength: 140 })
  @Transform(trim)
  @IsString()
  @MinLength(1)
  @MaxLength(140)
  note!: string;
}

/** GET /admin/allocations. Dates are Asia/Dhaka calendar days, inclusive. */
export class ListAllocationsQueryDto {
  @ApiPropertyOptional({
    example: 'Mirpur',
    description:
      "Part of the reference, the agent's name or mobile, or the note",
  })
  @IsOptional()
  @Transform(trimOrDrop)
  @IsString()
  @MinLength(1)
  @MaxLength(100)
  q?: string;

  @ApiPropertyOptional({ example: '2' })
  @IsOptional()
  @Transform(trim)
  @IsString()
  @Matches(USER_ID)
  agentId?: string;

  @ApiPropertyOptional({ example: '2026-11-01' })
  @IsOptional()
  @IsString()
  @Matches(DATE)
  from?: string;

  @ApiPropertyOptional({ example: '2026-11-30' })
  @IsOptional()
  @IsString()
  @Matches(DATE)
  to?: string;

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
}
