import { keepPreviousData, useQuery } from '@tanstack/react-query';
import type { AuthUser } from '../auth/types';
import { api } from '../lib/api';

// Shapes of the account API (backend src/account/account.service.ts).
export type TransactionType =
  'ALLOCATION' | 'CASH_IN' | 'SEND_MONEY' | 'PAYMENT' | 'CASH_OUT';

export interface Wallet {
  walletNumber: string;
  // Decimal string such as "2000.00" (SRS 5.3).
  balance: string;
}

export interface Party {
  walletNumber: string | null;
  name: string;
}

export interface Transaction {
  reference: string;
  type: TransactionType;
  status: 'PENDING' | 'COMPLETED' | 'FAILED';
  amount: string;
  direction: 'IN' | 'OUT';
  sender: Party;
  receiver: Party;
  balanceAfter: string | null;
  createdAt: string;
}

export interface TransactionPage {
  items: Transaction[];
  page: number;
  size: number;
  total: number;
  totalPages: number;
}

// AuthProvider clears the query cache on sign out, so these keys never show
// one user's data to the next.
export function useMe() {
  return useQuery({
    queryKey: ['me'],
    queryFn: async ({ signal }) => {
      const { data } = await api.get<AuthUser>('/me', { signal });
      return data;
    },
  });
}

export function useWallet() {
  return useQuery({
    queryKey: ['wallet'],
    queryFn: async ({ signal }) => {
      const { data } = await api.get<Wallet>('/wallet', { signal });
      return data;
    },
  });
}

export function useTransactions(params: {
  page: number;
  size: number;
  type?: TransactionType;
}) {
  return useQuery({
    queryKey: ['transactions', params],
    queryFn: async ({ signal }) => {
      const { data } = await api.get<TransactionPage>('/transactions', {
        signal,
        params,
      });
      return data;
    },
    // Keep the current page on screen while the next one loads.
    placeholderData: keepPreviousData,
  });
}
