import { z } from 'zod';

// FR-TXN-02 and FR-TXN-07: the API repeats these checks before moving money.
export const sendMoneySchema = z.object({
  toWalletNumber: z
    .string()
    .trim()
    .regex(
      /^01[3-9]\d{8}$/,
      'Enter an 11-digit wallet number like 01711000002',
    ),
  amount: z
    .string()
    .trim()
    .regex(
      /^\d{1,12}(\.\d{1,2})?$/,
      'Enter an amount like 500 or 2500.50 (at most 2 decimals)',
    )
    .refine((value) => Number(value) >= 10, 'The smallest amount is 10.00')
    .refine(
      (value) => Number(value) <= 25000,
      'The largest amount is 25,000.00',
    ),
  note: z.string().trim().max(140, 'Note must be 140 characters or fewer'),
});

export type SendMoneyFormValues = z.infer<typeof sendMoneySchema>;
