import { ApiProperty } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import { Allow, IsString, Matches } from 'class-validator';

const trim = ({ value }: { value: unknown }) =>
  typeof value === 'string' ? value.trim() : value;

/** POST /transactions/cash-in (FR-TXN-01). */
export class CashInDto {
  // The wallet number is the customer's mobile (SRS 1.2).
  @ApiProperty({ example: '01711000001' })
  @Transform(trim)
  @IsString()
  @Matches(/^01[3-9]\d{8}$/)
  toWalletNumber!: string;

  // Checked by parseAmount() and checkLimits() so it can answer the 422
  // codes of SRS 5.3.
  @ApiProperty({ example: '5000.00', description: 'Decimal string' })
  @Allow()
  amount!: unknown;
}
