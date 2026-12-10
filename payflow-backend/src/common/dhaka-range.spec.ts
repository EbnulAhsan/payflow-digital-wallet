import { HttpException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { checkRange, dhakaDayConditions } from './dhaka-range';

function codeOf(run: () => void): string | undefined {
  try {
    run();
    return undefined;
  } catch (error) {
    return ((error as HttpException).getResponse() as { code: string }).code;
  }
}

describe('checkRange (FR-HIS-02)', () => {
  it.each([
    [undefined, undefined],
    ['2026-01-01', undefined],
    [undefined, '2026-01-01'],
    ['2026-01-01', '2026-01-01'],
    // 366 days, both ends included.
    ['2024-01-01', '2024-12-31'],
  ])('accepts from=%p to=%p', (from, to) => {
    expect(codeOf(() => checkRange(from, to))).toBeUndefined();
  });

  it.each([
    ['2026-02-30', undefined, 'VALIDATION_FAILED'],
    [undefined, '2026-13-01', 'VALIDATION_FAILED'],
    ['2026-02-02', '2026-02-01', 'VALIDATION_FAILED'],
    ['2024-01-01', '2025-01-01', 'RANGE_TOO_LONG'],
  ])('refuses from=%p to=%p with %s', (from, to, code) => {
    expect(codeOf(() => checkRange(from, to))).toBe(code);
  });
});

describe('dhakaDayConditions', () => {
  const sql = (parts: Prisma.Sql[]) => parts.map((part) => part.sql);

  it('adds nothing without dates', () => {
    expect(dhakaDayConditions('a.created_at')).toEqual([]);
  });

  it('bounds the column by Dhaka midnights, end exclusive', () => {
    const conditions = dhakaDayConditions(
      'a.created_at',
      '2026-12-01',
      '2026-12-09',
    );

    expect(sql(conditions)).toEqual([
      "a.created_at >= (?::date)::timestamp AT TIME ZONE 'Asia/Dhaka'",
      "a.created_at < ((?::date + 1)::timestamp AT TIME ZONE 'Asia/Dhaka')",
    ]);
    expect(conditions.flatMap((part) => part.values)).toEqual([
      '2026-12-01',
      '2026-12-09',
    ]);
  });
});
