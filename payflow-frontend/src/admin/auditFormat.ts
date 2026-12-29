import { formatBdt } from '../lib/money';
import type { AuditAction, AuditData, AuditEntityType } from './auditApi';

export const ACTION_LABEL: Record<AuditAction, string> = {
  ACCOUNT_REGISTERED: 'Account registered',
  ACCOUNT_ACTIVATED: 'Account activated',
  ACCOUNT_REJECTED: 'Account rejected',
  ACCOUNT_DEACTIVATED: 'Account deactivated',
  ACCOUNT_REACTIVATED: 'Account reactivated',
  ACCOUNT_UPDATED: 'Account updated',
  PROFILE_UPDATED: 'Profile updated',
  ACCOUNT_LOCKED: 'Account locked',
  AGENT_CREATED: 'Agent created',
  PASSWORD_CHANGED: 'Password changed',
  FUND_ALLOCATED: 'Funds allocated',
  CASH_IN_COMPLETED: 'Cash-in',
  SEND_MONEY_COMPLETED: 'Money sent',
  PAYMENT_COMPLETED: 'Merchant payment',
  CASHOUT_CANCELLED: 'Cash-out cancelled',
};

// Text and background pairs that pass WCAG 2.1 AA contrast. Green: an
// account or money made available; red: taken away; amber: needs attention;
// blue and violet: created or changed.
const GREEN = 'bg-emerald-100 text-emerald-900';
const RED = 'bg-rose-100 text-rose-900';
const AMBER = 'bg-amber-100 text-amber-900';
const BLUE = 'bg-sky-100 text-sky-900';
const VIOLET = 'bg-violet-100 text-violet-900';
const SLATE = 'bg-slate-200 text-slate-900';

export const ACTION_TONE: Record<AuditAction, string> = {
  ACCOUNT_REGISTERED: SLATE,
  ACCOUNT_ACTIVATED: GREEN,
  ACCOUNT_REJECTED: RED,
  ACCOUNT_DEACTIVATED: RED,
  ACCOUNT_REACTIVATED: GREEN,
  ACCOUNT_UPDATED: BLUE,
  PROFILE_UPDATED: BLUE,
  ACCOUNT_LOCKED: AMBER,
  AGENT_CREATED: BLUE,
  PASSWORD_CHANGED: BLUE,
  FUND_ALLOCATED: VIOLET,
  CASH_IN_COMPLETED: VIOLET,
  SEND_MONEY_COMPLETED: VIOLET,
  PAYMENT_COMPLETED: VIOLET,
  CASHOUT_CANCELLED: AMBER,
};

export const ENTITY_LABEL: Record<AuditEntityType, string> = {
  USER: 'User',
  TRANSACTION: 'Transaction',
  CASHOUT_REQUEST: 'Cash-out',
};

// SRS 2.5: times are stored in UTC and shown in Asia/Dhaka. The audit trail
// keeps the seconds, so two quick changes are told apart.
export const dhakaTimestamp = new Intl.DateTimeFormat('en-GB', {
  timeZone: 'Asia/Dhaka',
  day: '2-digit',
  month: 'short',
  year: 'numeric',
  hour: '2-digit',
  minute: '2-digit',
  second: '2-digit',
  hour12: false,
});

const FIELD_LABEL: Record<string, string> = {
  status: 'Status',
  statusReason: 'Reason',
  walletId: 'Wallet ID',
  fullName: 'Name',
  mobile: 'Mobile',
  email: 'Email',
  role: 'Role',
  mustResetPw: 'Must set password',
  lockedUntil: 'Locked until',
  failedLogins: 'Failed logins',
  revokedSessions: 'Sessions ended',
  cancelledCashoutRequestIds: 'Cash-outs cancelled',
  cause: 'Cause',
  amount: 'Amount',
  reference: 'Reference',
  note: 'Note',
  recipientId: 'Recipient ID',
  agentId: 'Agent ID',
  agentWalletBalance: 'Agent float',
  customerWalletBalance: 'Customer balance',
  customerId: 'Customer ID',
  senderWalletBalance: 'Sender balance',
  recipientWalletBalance: 'Recipient balance',
  treasuryBalance: 'Treasury',
};

const ENUM_FIELDS = new Set(['status', 'role', 'cause']);
const MONEY = /^-?\d+(\.\d{1,2})?$/;
const ISO_TIME = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/;

/** "agentWalletBalance" -> "Agent float"; unknown keys are spelled out. */
export function fieldLabel(key: string): string {
  if (FIELD_LABEL[key]) return FIELD_LABEL[key];
  const words = key.replace(/([a-z\d])([A-Z])/g, '$1 $2').toLowerCase();
  return words.charAt(0).toUpperCase() + words.slice(1);
}

const isMoneyField = (key: string) =>
  key === 'amount' || key.endsWith('Balance');

/** One stored value as a person would read it. */
export function formatValue(key: string, value: unknown): string {
  if (value === null || value === undefined || value === '') return '—';
  if (typeof value === 'boolean') return value ? 'Yes' : 'No';
  if (Array.isArray(value)) {
    return value.length === 0 ? 'None' : value.map(String).join(', ');
  }
  if (typeof value === 'object') return JSON.stringify(value);
  const text = String(value);
  if (isMoneyField(key) && MONEY.test(text)) {
    return text.startsWith('-')
      ? `−${formatBdt(text.slice(1))}`
      : formatBdt(text);
  }
  if (ISO_TIME.test(text) && !Number.isNaN(Date.parse(text))) {
    return dhakaTimestamp.format(new Date(text));
  }
  if (ENUM_FIELDS.has(key) && /^[A-Z_]+$/.test(text)) {
    const words = text.toLowerCase().replace(/_/g, ' ');
    return words.charAt(0).toUpperCase() + words.slice(1);
  }
  return text;
}

export interface Field {
  key: string;
  label: string;
  value: string;
}

/** The before or after data as labelled, readable fields, in stored order. */
export function fieldsOf(data: AuditData): Field[] {
  if (!data) return [];
  return Object.entries(data).map(([key, value]) => ({
    key,
    label: fieldLabel(key),
    value: formatValue(key, value),
  }));
}

/** Keys whose value differs between before and after. */
export function changedKeys(before: AuditData, after: AuditData): Set<string> {
  const keys = new Set([
    ...Object.keys(before ?? {}),
    ...Object.keys(after ?? {}),
  ]);
  return new Set(
    [...keys].filter(
      (key) =>
        JSON.stringify(before?.[key] ?? null) !==
        JSON.stringify(after?.[key] ?? null),
    ),
  );
}
