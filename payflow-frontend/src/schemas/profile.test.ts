import { describe, expect, it } from 'vitest';
import { changePasswordSchema, profileSchema } from './profile';

const messages = (result: {
  success: boolean;
  error?: { issues: { message: string }[] };
}) => result.error?.issues.map((issue) => issue.message) ?? [];

describe('profileSchema', () => {
  it('accepts a name and an email and trims them', () => {
    const result = profileSchema.safeParse({
      fullName: '  Rahim Uddin ',
      email: ' rahim@example.com ',
    });
    expect(result.success).toBe(true);
    expect(result.data).toEqual({
      fullName: 'Rahim Uddin',
      email: 'rahim@example.com',
    });
  });

  it.each([
    [{ fullName: '   ', email: 'a@example.com' }, 'Full name is required'],
    [
      { fullName: 'A'.repeat(121), email: 'a@example.com' },
      'Full name must be 120 characters or fewer',
    ],
    [
      { fullName: 'Rahim', email: 'not-an-email' },
      'Enter a valid email address',
    ],
  ])('rejects %j', (input, message) => {
    expect(messages(profileSchema.safeParse(input))).toContain(message);
  });
});

describe('changePasswordSchema', () => {
  const valid = {
    currentPassword: 'OldPass123',
    newPassword: 'BrandNew987',
    confirmPassword: 'BrandNew987',
  };

  it('accepts a valid change', () => {
    expect(changePasswordSchema.safeParse(valid).success).toBe(true);
  });

  it.each([
    [{ newPassword: 'Ab1', confirmPassword: 'Ab1' }, 'at least 8'],
    [
      { newPassword: 'OnlyLetters', confirmPassword: 'OnlyLetters' },
      'letter and a number',
    ],
    [
      { newPassword: '1234567890', confirmPassword: '1234567890' },
      'letter and a number',
    ],
    [{ confirmPassword: 'Different123' }, 'do not match'],
    [
      { newPassword: 'OldPass123', confirmPassword: 'OldPass123' },
      'different from the current',
    ],
    [{ currentPassword: '' }, 'Current password is required'],
  ])('rejects %j', (override, text) => {
    const result = changePasswordSchema.safeParse({ ...valid, ...override });
    expect(messages(result).join(' | ')).toContain(text);
  });
});
