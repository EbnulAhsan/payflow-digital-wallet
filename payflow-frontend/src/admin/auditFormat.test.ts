import { describe, expect, it } from 'vitest';
import { AUDIT_ACTIONS } from './auditApi';
import {
  ACTION_LABEL,
  ACTION_TONE,
  changedKeys,
  dhakaTimestamp,
  fieldLabel,
  fieldsOf,
  formatValue,
} from './auditFormat';

describe('audit formatting', () => {
  it('has a label and a colour for every action', () => {
    for (const action of AUDIT_ACTIONS) {
      expect(ACTION_LABEL[action]).toBeTruthy();
      expect(ACTION_TONE[action]).toMatch(/^bg-\S+ text-\S+$/);
    }
  });

  it.each([
    ['agentWalletBalance', 'Agent float'],
    ['statusReason', 'Reason'],
    ['someNewField', 'Some new field'],
  ])('labels %s as %s', (key, label) => {
    expect(fieldLabel(key)).toBe(label);
  });

  it.each<[string, unknown, string]>([
    ['amount', '100000.00', '৳ 100,000.00'],
    ['treasuryBalance', '-2500.00', '−৳ 2,500.00'],
    ['status', 'INACTIVE', 'Inactive'],
    ['role', 'AGENT', 'Agent'],
    ['mustResetPw', true, 'Yes'],
    ['mustResetPw', false, 'No'],
    ['statusReason', null, '—'],
    ['cancelledCashoutRequestIds', [], 'None'],
    ['cancelledCashoutRequestIds', ['3', '4'], '3, 4'],
    ['walletId', '12', '12'],
    ['note', 'Opening float', 'Opening float'],
    ['extra', { a: 1 }, '{"a":1}'],
  ])('shows %s = %p as %p', (key, value, text) => {
    expect(formatValue(key, value)).toBe(text);
  });

  it('shows stored times in Dhaka with seconds', () => {
    expect(formatValue('lockedUntil', '2026-12-09T04:30:05.000Z')).toBe(
      dhakaTimestamp.format(new Date('2026-12-09T04:30:05.000Z')),
    );
    expect(dhakaTimestamp.format(new Date('2026-12-09T04:30:05Z'))).toMatch(
      /10:30:05/,
    );
  });

  it('lists fields in stored order and finds what changed', () => {
    const before = { status: 'ACTIVE', statusReason: null };
    const after = { status: 'INACTIVE', statusReason: 'Fraud', extra: 1 };

    expect(fieldsOf(after).map((field) => field.label)).toEqual([
      'Status',
      'Reason',
      'Extra',
    ]);
    expect(fieldsOf(null)).toEqual([]);
    expect([...changedKeys(before, after)]).toEqual([
      'status',
      'statusReason',
      'extra',
    ]);
    expect([...changedKeys(null, null)]).toEqual([]);
  });
});
