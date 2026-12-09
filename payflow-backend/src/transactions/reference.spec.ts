import { generateReference } from './reference';

describe('generateReference (FR-TXN-08)', () => {
  it('matches PF-YYYYMMDD-XXXXXXXX', () => {
    expect(generateReference()).toMatch(/^PF-\d{8}-[A-Z0-9]{8}$/);
  });

  it('uses the Dhaka calendar day (UTC+6)', () => {
    // 20:00 UTC on 10 Nov is already 11 Nov in Dhaka.
    expect(generateReference(new Date('2026-11-10T20:00:00Z'))).toMatch(
      /^PF-20261111-/,
    );
    expect(generateReference(new Date('2026-11-10T17:59:00Z'))).toMatch(
      /^PF-20261110-/,
    );
  });

  it('does not repeat across many references', () => {
    const references = new Set(
      Array.from({ length: 5000 }, () => generateReference()),
    );
    expect(references.size).toBe(5000);
  });
});
