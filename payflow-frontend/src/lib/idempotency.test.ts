import { afterEach, describe, expect, it } from 'vitest';
import { newIdempotencyKey } from './idempotency';

const UUID_V4 =
  /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const original = Object.getOwnPropertyDescriptor(crypto, 'randomUUID');

describe('newIdempotencyKey (FR-TXN-09)', () => {
  afterEach(() => {
    if (original) Object.defineProperty(crypto, 'randomUUID', original);
  });

  it('makes a different UUID v4 each time', () => {
    const keys = new Set(Array.from({ length: 50 }, newIdempotencyKey));
    expect(keys.size).toBe(50);
    for (const key of keys) expect(key).toMatch(UUID_V4);
  });

  it('still makes a UUID v4 where crypto.randomUUID is missing (plain HTTP)', () => {
    Object.defineProperty(crypto, 'randomUUID', {
      value: undefined,
      configurable: true,
    });

    const keys = new Set(Array.from({ length: 50 }, newIdempotencyKey));
    expect(keys.size).toBe(50);
    for (const key of keys) expect(key).toMatch(UUID_V4);
  });
});
