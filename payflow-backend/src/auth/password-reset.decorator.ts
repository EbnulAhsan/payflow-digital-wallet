import { SetMetadata } from '@nestjs/common';

export const ALLOW_DURING_PASSWORD_RESET_KEY = 'allowDuringPasswordReset';

/**
 * FR-ADM-03: while an account must set a new password (users.must_reset_pw),
 * JwtAuthGuard answers 403 PASSWORD_RESET_REQUIRED on every protected route
 * except the few marked with this decorator (reading your own profile and
 * setting the new password). Public routes such as login, refresh and logout
 * are not affected.
 */
export const AllowDuringPasswordReset = () =>
  SetMetadata(ALLOW_DURING_PASSWORD_RESET_KEY, true);
