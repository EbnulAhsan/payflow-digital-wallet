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

/** POST /transactions/send (FR-TXN-02). */
export class SendMoneyDto {
  @ApiProperty({ example: '01711000002' })
  @Transform(trim)
  @IsString()
  @Matches(/^01[3-9]\d{8}$/)
  toWalletNumber!: string;

  @ApiProperty({ example: '3000.00', description: 'Decimal string' })
  @Allow()
  amount!: unknown;

  @ApiPropertyOptional({ example: 'Rent share', maxLength: 140 })
  @IsOptional()
  @Transform(trim)
  @IsString()
  @MaxLength(140)
  note?: string;
}
