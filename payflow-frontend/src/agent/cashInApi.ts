import { useMutation, useQueryClient } from '@tanstack/react-query';
import { api } from '../lib/api';
import type { CashInFormValues } from '../schemas/cashIn';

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
    // The float and the history change together, also after a refusal,
    // which the history shows as FAILED.
    onSettled: () =>
      Promise.all([
        queryClient.invalidateQueries({ queryKey: ['wallet'] }),
        queryClient.invalidateQueries({ queryKey: ['transactions'] }),
      ]),
  });
}
