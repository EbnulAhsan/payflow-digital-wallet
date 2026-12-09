import { z } from 'zod';

// FR-AUTH-04: a user may change only the name and the email.
export const profileSchema = z.object({
  fullName: z
    .string()
    .trim()
    .min(1, 'Full name is required')
    .max(120, 'Full name must be 120 characters or fewer'),
  email: z
    .string()
    .trim()
    .max(254, 'Email must be 254 characters or fewer')
    .refine(
      (value) => z.email().safeParse(value).success,
      'Enter a valid email address',
    ),
});

export type ProfileFormValues = z.infer<typeof profileSchema>;

// FR-AUTH-05: the new password follows the registration rules.
export const changePasswordSchema = z
  .object({
    currentPassword: z.string().min(1, 'Current password is required'),
    newPassword: z
      .string()
      .min(8, 'Password must be at least 8 characters')
      .max(64, 'Password must be 64 characters or fewer')
      .regex(/(?=.*[A-Za-z])(?=.*\d)/, 'Password needs a letter and a number'),
    confirmPassword: z.string().min(1, 'Confirm the new password'),
  })
  .refine((values) => values.newPassword === values.confirmPassword, {
    path: ['confirmPassword'],
    message: 'The two passwords do not match',
  })
  .refine((values) => values.newPassword !== values.currentPassword, {
    path: ['newPassword'],
    message: 'The new password must be different from the current one',
  });

export type ChangePasswordFormValues = z.infer<typeof changePasswordSchema>;
