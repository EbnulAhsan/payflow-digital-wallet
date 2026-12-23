import { problem } from '../common/problems';

// NUMERIC(14,2): at most 12 whole digits and 2 decimals (SRS 5.2).
const AMOUNT_PATTERN = /^(\d{1,12})(?:\.(\d{1,2}))?$/;

/**
 * BR-07 / FR-TXN-07: money arrives as a decimal string ("3000.00", SRS 5.3),
 * must be above zero and have at most 2 decimals. Returns it as a canonical
 * two-decimal string, so no float ever touches a balance.
 */
export function parseAmount(value: unknown): string {
  const match =
    typeof value === 'string' ? AMOUNT_PATTERN.exec(value.trim()) : null;
  if (!match) {
    throw problem(
      422,
      'AMOUNT_INVALID',
      'Invalid amount',
      'Send the amount as a decimal string with at most 2 decimals, e.g. "1000.00"',
      ['amount: must be a decimal string with at most 2 decimals'],
    );
  }
  const whole = match[1].replace(/^0+(?=\d)/, '');
  const fraction = (match[2] ?? '').padEnd(2, '0');
  if (/^0+$/.test(whole) && fraction === '00') {
    throw problem(
      422,
      'AMOUNT_INVALID',
      'Invalid amount',
      'The amount must be greater than 0.00',
      ['amount: must be greater than 0'],
    );
  }
  return `${whole}.${fraction}`;
}

/** FR-TXN-07: transaction limits are compared in cents, never as floats. */
export function checkLimits(amount: string): void {
  const cents = BigInt(amount.replace('.', ''));
  if (cents < 1_000n) {
    throw problem(
      422,
      'AMOUNT_BELOW_MIN',
      'Amount below minimum',
      'The smallest amount is 10.00 BDT',
      ['amount: must be at least 10.00'],
    );
  }
  if (cents > 2_500_000n) {
    throw problem(
      422,
      'AMOUNT_ABOVE_MAX',
      'Amount above maximum',
      'The largest amount is 25,000.00 BDT',
      ['amount: must be at most 25,000.00'],
    );
  }
}
