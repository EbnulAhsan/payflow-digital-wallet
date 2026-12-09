import { randomInt } from 'node:crypto';

const ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789';
// The date part is the Dhaka calendar day (SRS 2.5: times shown in UTC+6).
const dhakaDay = new Intl.DateTimeFormat('en-CA', {
  timeZone: 'Asia/Dhaka',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
});

/**
 * FR-TXN-08: PF-YYYYMMDD-XXXXXXXX, 8 random uppercase letters and digits
 * from a CSPRNG (36^8 ≈ 2.8 trillion per day). UNIQUE (reference) in the
 * database is the final guarantee (BR-10).
 */
export function generateReference(now: Date = new Date()): string {
  const day = dhakaDay.format(now).replaceAll('-', '');
  let suffix = '';
  for (let i = 0; i < 8; i += 1) {
    suffix += ALPHABET[randomInt(ALPHABET.length)];
  }
  return `PF-${day}-${suffix}`;
}
