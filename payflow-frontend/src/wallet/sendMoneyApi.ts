import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from '../lib/api';
import type { SendMoneyFormValues } from '../schemas/sendMoney';
import type { Wallet } from './walletApi';

export interface SendMoneyRecipient {
  walletNumber: string;
  name: string;
  role: 'CUSTOMER';
}

export interface SendMoneyResult {
  reference: string;
  type: 'SEND_MONEY';
  status: 'COMPLETED';
  amount: string;
  from: { walletNumber: string; name: string };
  to: { walletNumber: string; name: string };
  balanceAfter: string;
  note: string | null;
  createdAt: string;
  completedAt: string;
}

export function useSendMoneyRecipientLookup(walletNumber: string) {
  return useQuery({
    queryKey: ['send-money-recipient-lookup', walletNumber],
    queryFn: async ({ signal }) => {
      const { data } = await api.get<SendMoneyRecipient>('/wallets/lookup', {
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

export function useSendMoney() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async ({
      values,
      idempotencyKey,
    }: {
      values: SendMoneyFormValues;
      idempotencyKey: string;
    }) => {
      const { data } = await api.post<SendMoneyResult>(
        '/transactions/send',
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
    onSettled: () =>
      Promise.all([
        queryClient.invalidateQueries({ queryKey: ['wallet'] }),
        queryClient.invalidateQueries({ queryKey: ['transactions'] }),
      ]),
  });
}
