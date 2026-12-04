import { formatBdt } from '../lib/money';
import type { Transaction, TransactionType } from './walletApi';

export const TYPE_LABEL: Record<TransactionType, string> = {
  ALLOCATION: 'Allocation',
  CASH_IN: 'Cash-in',
  SEND_MONEY: 'Send money',
  PAYMENT: 'Payment',
  CASH_OUT: 'Cash-out',
};

// Only a completed transaction moved money, so only it gets a sign.
export function signedAmount({ amount, direction, status }: Transaction) {
  if (status !== 'COMPLETED') return formatBdt(amount);
  return `${direction === 'IN' ? '+' : '-'} ${formatBdt(amount)}`;
}
