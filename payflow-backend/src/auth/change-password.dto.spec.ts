import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { ChangePasswordDto } from './change-password.dto';

const OLD = 'OldPass123';
const NEW = 'BrandNew987';

describe('ChangePasswordDto', () => {
  const check = (body: object) =>
    validate(plainToInstance(ChangePasswordDto, body)).then((errors) =>
      errors.map((e) => e.property),
    );

  it('accepts a valid pair', async () => {
    expect(await check({ currentPassword: OLD, newPassword: NEW })).toEqual([]);
  });

  it.each([
    ['too short', 'Ab1'],
    ['no digit', 'OnlyLetters'],
    ['no letter', '1234567890'],
    ['too long', 'A1'.repeat(33)],
    ['a common password', 'password123'],
  ])('rejects a new password that is %s', async (_label, newPassword) => {
    expect(await check({ currentPassword: OLD, newPassword })).toEqual([
      'newPassword',
    ]);
  });

  it('rejects a missing current password', async () => {
    expect(await check({ newPassword: NEW })).toEqual(['currentPassword']);
  });
});
