import { UserRole } from '@prisma/client';

/**
 * FR-ADM-03: only an admin-created AGENT, who starts with a temporary
 * password, must set a new one at first login. Admins, customers and
 * merchants are never forced, whatever users.must_reset_pw holds.
 */
export function requiresPasswordReset(user: {
  role: UserRole;
  mustResetPw: boolean;
}): boolean {
  return user.role === UserRole.AGENT && user.mustResetPw;
}
