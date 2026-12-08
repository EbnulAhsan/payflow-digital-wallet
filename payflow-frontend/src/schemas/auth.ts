import { z } from 'zod';

// SRS 5.2: mobile is 11 digits, 01[3-9]XXXXXXXX
const MOBILE_PATTERN = /^01[3-9][0-9]{8}$/;

export const loginSchema = z.object({
  identifier: z
    .string()
    .trim()
    .min(1, 'Mobile or email is required')
    .refine(
      (value) =>
        MOBILE_PATTERN.test(value) || z.email().safeParse(value).success,
      'Enter a valid 11-digit mobile number or email',
    ),
  password: z.string().min(1, 'Password is required'),
});

export type LoginFormValues = z.infer<typeof loginSchema>;

export const registerSchema = z.object({
  role: z.enum(['CUSTOMER', 'MERCHANT']),
  fullName: z
    .string()
    .trim()
    .min(1, 'Full name is required')
    .max(120, 'Full name must be 120 characters or fewer'),
  mobile: z
    .string()
    .trim()
    .regex(MOBILE_PATTERN, 'Enter a valid 11-digit mobile number'),
  email: z
    .string()
    .trim()
    .max(254, 'Email must be 254 characters or fewer')
    .refine(
      (value) => z.email().safeParse(value).success,
      'Enter a valid email address',
    ),
  password: z
    .string()
    .min(8, 'Password must be at least 8 characters')
    .max(64, 'Password must be 64 characters or fewer')
    .regex(/(?=.*[A-Za-z])(?=.*\d)/, 'Password needs a letter and a number'),
});

export type RegisterFormValues = z.infer<typeof registerSchema>;

// FR-AUTH-05 / FR-ADM-03 first-login reset. NFR-SEC-01: 8-64 characters with
// a letter and a digit (the server also checks the breached-password list).
export const setPasswordSchema = z
  .object({
    currentPassword: z.string().min(1, 'Enter your temporary password'),
    newPassword: z
      .string()
      .min(8, 'Use at least 8 characters')
      .max(64, 'Use at most 64 characters')
      .regex(/[A-Za-z]/, 'Include at least one letter')
      .regex(/\d/, 'Include at least one digit'),
    confirmPassword: z.string().min(1, 'Type the new password again'),
  })
  .superRefine((values, context) => {
    if (
      values.confirmPassword &&
      values.confirmPassword !== values.newPassword
    ) {
      context.addIssue({
        code: 'custom',
        path: ['confirmPassword'],
        message: 'The two new passwords do not match',
      });
    }
    if (values.newPassword && values.newPassword === values.currentPassword) {
      context.addIssue({
        code: 'custom',
        path: ['newPassword'],
        message: 'Choose a password different from the temporary one',
      });
    }
  });

export type SetPasswordFormValues = z.infer<typeof setPasswordSchema>;
