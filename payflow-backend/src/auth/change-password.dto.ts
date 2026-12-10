import { ApiProperty } from '@nestjs/swagger';
import {
  IsString,
  Matches,
  MaxLength,
  MinLength,
  Validate,
} from 'class-validator';
import { NotCommonBreachedPasswordConstraint } from './not-common-password.validator';

/** POST /me/password (FR-AUTH-05; first login after FR-ADM-03). */
export class ChangePasswordDto {
  @ApiProperty({ description: 'The current or temporary password' })
  @IsString()
  @MinLength(1)
  @MaxLength(64)
  currentPassword!: string;

  // NFR-SEC-01: the same rules as registration.
  @ApiProperty({ minLength: 8, maxLength: 64 })
  @IsString()
  @MinLength(8)
  @MaxLength(64)
  @Matches(/(?=.*[A-Za-z])(?=.*\d)/)
  @Validate(NotCommonBreachedPasswordConstraint)
  newPassword!: string;
}
