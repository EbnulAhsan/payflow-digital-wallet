import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import {
  Allow,
  IsOptional,
  IsString,
  Matches,
  MaxLength,
} from 'class-validator';

const trim = ({ value }: { value: unknown }) =>
  typeof value === 'string' ? value.trim() : value;

/** POST /transactions/payment (FR-TXN-03). */
export class PaymentDto {
  // The wallet number is the merchant's mobile (SRS 1.2).
  @ApiProperty({ example: '01911000001' })
  @Transform(trim)
  @IsString()
  @Matches(/^01[3-9]\d{8}$/)
  toWalletNumber!: string;

  // Checked by parseAmount() and checkLimits() so it can answer the 422
  // codes of SRS 5.3.
  @ApiProperty({ example: '1200.00', description: 'Decimal string' })
  @Allow()
  amount!: unknown;

  // transactions.note is VARCHAR(140) (SRS 5.2).
  @ApiPropertyOptional({ example: 'Lunch', maxLength: 140 })
  @IsOptional()
  @Transform(trim)
  @IsString()
  @MaxLength(140)
  note?: string;
}
