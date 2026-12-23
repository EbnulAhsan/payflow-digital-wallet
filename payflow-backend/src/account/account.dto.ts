import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform, Type } from 'class-transformer';
import {
  Allow,
  IsEmail,
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  Matches,
  Max,
  MaxLength,
  Min,
  MinLength,
  Validate,
} from 'class-validator';
import { NotCommonBreachedPasswordConstraint } from '../auth/not-common-password.validator';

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

const trim = ({ value }: { value: unknown }) =>
  typeof value === 'string' ? value.trim() : value;
const trimLower = ({ value }: { value: unknown }) =>
  typeof value === 'string' ? value.trim().toLowerCase() : value;

/** GET /wallets/lookup (FR-WAL-03): a registered mobile identifies a wallet. */
export class WalletLookupQueryDto {
  @ApiProperty({ example: '01711000001' })
  @Transform(trim)
  @IsString()
  @Matches(/^01[3-9]\d{8}$/)
  number!: string;
}

/**
 * PATCH /me (FR-AUTH-04): a user may change only the name and the email.
 * id, mobile (the wallet number, SRS 1.2), role, status and balance are
 * accepted here only so the service can answer 422 FIELD_IMMUTABLE
 * (SRS 5.3) instead of a generic error.
 */
export class UpdateProfileDto {
  @ApiPropertyOptional({ example: 'Rahim Uddin', maxLength: 120 })
  @IsOptional()
  @Transform(trim)
  @IsString()
  @MinLength(1)
  @MaxLength(120)
  fullName?: string;

  @ApiPropertyOptional({ example: 'rahim@example.com', maxLength: 254 })
  @IsOptional()
  @Transform(trimLower)
  @IsEmail()
  @MaxLength(254)
  email?: string;

  @ApiPropertyOptional({ description: 'Not editable: 422 FIELD_IMMUTABLE' })
  @Allow()
  id?: unknown;

  @ApiPropertyOptional({ description: 'Not editable: 422 FIELD_IMMUTABLE' })
  @Allow()
  mobile?: unknown;

  @ApiPropertyOptional({ description: 'Not editable: 422 FIELD_IMMUTABLE' })
  @Allow()
  role?: unknown;

  @ApiPropertyOptional({ description: 'Not editable: 422 FIELD_IMMUTABLE' })
  @Allow()
  status?: unknown;

  @ApiPropertyOptional({ description: 'Not editable: 422 FIELD_IMMUTABLE' })
  @Allow()
  balance?: unknown;
}

/**
 * POST /me/password (FR-AUTH-05). The new password follows the same rules as
 * registration (8-64 characters, a letter and a digit, not a common password).
 */
export class ChangePasswordDto {
  @ApiProperty({ maxLength: 64 })
  @IsString()
  @MinLength(1)
  @MaxLength(64)
  currentPassword!: string;

  @ApiProperty({ minLength: 8, maxLength: 64 })
  @IsString()
  @MinLength(8)
  @MaxLength(64)
  @Matches(/(?=.*[A-Za-z])(?=.*\d)/)
  @Validate(NotCommonBreachedPasswordConstraint)
  newPassword!: string;
}
