import { z } from 'zod';

// FR-TXN-01 and FR-TXN-07: the same rules as the API, which checks everything
// again. Money is a decimal string (SRS 5.3).
export const cashInSchema = z.object({
  toWalletNumber: z
    .string()
    .trim()
    .regex(
      /^01[3-9]\d{8}$/,
      'Enter an 11-digit wallet number like 01711000001',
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
});

export type CashInFormValues = z.infer<typeof cashInSchema>;
