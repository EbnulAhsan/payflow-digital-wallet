import { ApiPropertyOptional } from '@nestjs/swagger';
import { Transform, Type } from 'class-transformer';
import {
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  Matches,
  Max,
  MaxLength,
  Min,
  MinLength,
} from 'class-validator';
import {
  AUDIT_ACTIONS,
  AUDIT_ENTITY_TYPES,
  type AuditAction,
  type AuditEntityType,
} from './audit';

const trim = ({ value }: { value: unknown }) =>
  typeof value === 'string' ? value.trim() : value;
// An empty text filter (e.g. "?actor=") means no filter.
const trimOrDrop = ({ value }: { value: unknown }) => {
  const trimmed = trim({ value });
  return trimmed === '' ? undefined : trimmed;
};

const DATE = /^\d{4}-\d{2}-\d{2}$/;

/**
 * GET /admin/audit-logs (FR-ADM-07). Text filters match part of a name or
 * mobile, or an exact ID; dates are Asia/Dhaka calendar days, inclusive.
 */
export class ListAuditLogsQueryDto {
  @ApiPropertyOptional({
    example: 'Admin',
    description: "Actor's user ID, or part of their name or mobile",
  })
  @IsOptional()
  @Transform(trimOrDrop)
  @IsString()
  @MinLength(1)
  @MaxLength(100)
  actor?: string;

  @ApiPropertyOptional({ enum: AUDIT_ACTIONS })
  @IsOptional()
  @Transform(trimOrDrop)
  @IsIn(AUDIT_ACTIONS)
  action?: AuditAction;

  @ApiPropertyOptional({ enum: AUDIT_ENTITY_TYPES })
  @IsOptional()
  @Transform(trimOrDrop)
  @IsIn(AUDIT_ENTITY_TYPES)
  entityType?: AuditEntityType;

  @ApiPropertyOptional({
    example: 'Rahim',
    description:
      'Entity ID, a transaction reference, or part of the affected user’s name or mobile',
  })
  @IsOptional()
  @Transform(trimOrDrop)
  @IsString()
  @MinLength(1)
  @MaxLength(100)
  entity?: string;

  @ApiPropertyOptional({ example: '2026-11-01' })
  @IsOptional()
  @Transform(trimOrDrop)
  @IsString()
  @Matches(DATE)
  from?: string;

  @ApiPropertyOptional({ example: '2026-11-30' })
  @IsOptional()
  @Transform(trimOrDrop)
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
