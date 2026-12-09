import { Prisma } from '@prisma/client';
import { problem } from './problems';

// FR-HIS-02: a range may span at most 366 days.
export const MAX_RANGE_DAYS = 366;

function toDay(value: string, field: string): number {
  const time = Date.parse(`${value}T00:00:00Z`);
  if (
    Number.isNaN(time) ||
    new Date(time).toISOString().slice(0, 10) !== value
  ) {
    throw problem(
      422,
      'VALIDATION_FAILED',
      'Validation failed',
      'Request validation failed',
      [`${field}: must be a real calendar date (YYYY-MM-DD)`],
    );
  }
  return time;
}

/**
 * Checks a from/to pair of YYYY-MM-DD days: each must be a real date, from
 * must not be after to, and the range must be at most 366 days long.
 */
export function checkRange(from?: string, to?: string): void {
  const start = from === undefined ? undefined : toDay(from, 'from');
  const end = to === undefined ? undefined : toDay(to, 'to');
  if (start === undefined || end === undefined) return;
  if (start > end) {
    throw problem(
      422,
      'VALIDATION_FAILED',
      'Validation failed',
      'Request validation failed',
      ['from: must not be after to'],
    );
  }
  if ((end - start) / 86_400_000 + 1 > MAX_RANGE_DAYS) {
    throw problem(
      422,
      'RANGE_TOO_LONG',
      'Date range too long',
      `Choose a range of at most ${MAX_RANGE_DAYS} days`,
    );
  }
}

/**
 * SQL conditions keeping `column` (a timestamptz) inside the Asia/Dhaka
 * (UTC+6) calendar days from..to, both inclusive. `column` must be a trusted
 * identifier, never user input.
 */
export function dhakaDayConditions(
  column: string,
  from?: string,
  to?: string,
): Prisma.Sql[] {
  const conditions: Prisma.Sql[] = [];
  const target = Prisma.raw(column);
  if (from) {
    // Midnight in Dhaka on the first day.
    conditions.push(
      Prisma.sql`${target} >= (${from}::date)::timestamp AT TIME ZONE 'Asia/Dhaka'`,
    );
  }
  if (to) {
    // Up to, not including, midnight in Dhaka after the last day.
    conditions.push(
      Prisma.sql`${target} < ((${to}::date + 1)::timestamp AT TIME ZONE 'Asia/Dhaka')`,
    );
  }
  return conditions;
}
