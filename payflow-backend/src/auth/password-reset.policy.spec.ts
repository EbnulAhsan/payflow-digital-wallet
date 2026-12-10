import { UserRole } from '@prisma/client';
import { requiresPasswordReset } from './password-reset.policy';

describe('requiresPasswordReset (FR-ADM-03)', () => {
  it('is true only for an agent who still has a temporary password', () => {
    expect(
      requiresPasswordReset({ role: UserRole.AGENT, mustResetPw: true }),
    ).toBe(true);
    expect(
      requiresPasswordReset({ role: UserRole.AGENT, mustResetPw: false }),
    ).toBe(false);
  });

  it.each([UserRole.ADMIN, UserRole.CUSTOMER, UserRole.MERCHANT])(
    'is never true for an %s',
    (role) => {
      expect(requiresPasswordReset({ role, mustResetPw: true })).toBe(false);
      expect(requiresPasswordReset({ role, mustResetPw: false })).toBe(false);
    },
  );
});
