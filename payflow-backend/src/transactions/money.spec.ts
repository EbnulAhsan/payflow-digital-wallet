import { HttpException } from '@nestjs/common';
import { parseAmount } from './money';

const codeOf = (value: unknown) => {
  try {
    parseAmount(value);
  } catch (error) {
    expect(error).toBeInstanceOf(HttpException);
    return (error as HttpException).getResponse();
  }
  throw new Error('expected AMOUNT_INVALID');
};

describe('parseAmount (BR-07, SRS 5.3 decimal strings)', () => {
  it.each([
    ['100000', '100000.00'],
    ['100000.5', '100000.50'],
    ['0.01', '0.01'],
    [' 25.10 ', '25.10'],
    ['007.5', '7.50'],
    ['999999999999.99', '999999999999.99'],
  ])('turns %p into %p', (input, expected) => {
    expect(parseAmount(input)).toBe(expected);
  });

  it.each([
    '0',
    '0.00',
    '000',
    '-50',
    '10.005',
    '1e5',
    'abc',
    '',
    '.5',
    '1000000000000',
    100,
    null,
    undefined,
  ])('answers 422 AMOUNT_INVALID for %p', (input) => {
    expect(codeOf(input)).toMatchObject({ code: 'AMOUNT_INVALID' });
  });
});
