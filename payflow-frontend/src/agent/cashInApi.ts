import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from '../lib/api';
import { readProblem } from '../lib/problem';
import type { CashInFormValues } from '../schemas/cashIn';
import type { Wallet } from '../wallet/walletApi';

export interface CashInRecipient {
  walletNumber: string;
  name: string;
  role: 'CUSTOMER';
}

// Shape of backend src/transactions/cash-in.service.ts.
export interface CashInResult {
  reference: string;
  type: 'CASH_IN';
  status: 'COMPLETED';
  amount: string;
  from: { walletNumber: string; name: string };
  to: { walletNumber: string; name: string };
  balanceAfter: string;
  createdAt: string;
  completedAt: string;
}

export function useCashInRecipientLookup(walletNumber: string) {
  return useQuery({
    queryKey: ['wallet-recipient-lookup', walletNumber],
    queryFn: async ({ signal }) => {
      const { data } = await api.get<CashInRecipient>('/wallets/lookup', {
        params: { number: walletNumber },
        signal,
      });
      return data;
    },
    enabled: /^01[3-9]\d{8}$/.test(walletNumber),
    retry: false,
    staleTime: 30_000,
  });
}

export function useCashIn() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async ({
      values,
      idempotencyKey,
    }: {
      values: CashInFormValues;
      idempotencyKey: string;
    }) => {
      const { data } = await api.post<CashInResult>(
        '/transactions/cash-in',
        values,
        { headers: { 'Idempotency-Key': idempotencyKey } },
      );
      return data;
    },
    onSuccess: (result) => {
      queryClient.setQueryData<Wallet>(['wallet'], (wallet) =>
        wallet
          ? { ...wallet, balance: result.balanceAfter }
          : {
              walletNumber: result.from.walletNumber,
              balance: result.balanceAfter,
            },
      );
    },
    onError: (error, { values }) => {
      if (readProblem(error)?.code === 'INVALID_RECIPIENT') {
        return queryClient.invalidateQueries({
          queryKey: ['wallet-recipient-lookup', values.toWalletNumber],
          exact: true,
        });
      }
    },
    // The float and the history change together, also after a refusal,
    // which the history shows as FAILED.
    onSettled: () =>
      Promise.all([
        queryClient.invalidateQueries({ queryKey: ['wallet'] }),
        queryClient.invalidateQueries({ queryKey: ['transactions'] }),
      ]),
  });
}
