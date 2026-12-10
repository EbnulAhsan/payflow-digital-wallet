import {
  keepPreviousData,
  useMutation,
  useQuery,
  useQueryClient,
} from '@tanstack/react-query';
import { api } from '../lib/api';
import type { AllocationFormValues } from '../schemas/admin';
import type { UserPage, UserStatus } from './usersApi';

// Shapes of the allocation API (backend src/transactions/allocation.service.ts).
export interface AllocationResult {
  reference: string;
  type: 'ALLOCATION';
  status: 'COMPLETED';
  amount: string;
  from: { walletNumber: string | null; name: string };
  to: { walletNumber: string | null; name: string };
  balanceAfter: string;
  note: string;
  createdAt: string;
  completedAt: string;
}

export interface AllocationItem {
  reference: string;
  status: 'COMPLETED' | 'FAILED';
  amount: string;
  note: string | null;
  failureCode: string | null;
  agent: { id: string; fullName: string; mobile: string };
  allocatedBy: { id: string; fullName: string };
  createdAt: string;
  completedAt: string | null;
}

export interface AllocationPage {
  items: AllocationItem[];
  page: number;
  size: number;
  total: number;
  totalPages: number;
  treasuryBalance: string;
}

export interface AllocationFilters {
  // Part of the reference, agent name or mobile, or note; '' = no search.
  q: string;
  agentId: string; // '' = all agents
  from: string; // YYYY-MM-DD (Dhaka) or ''
  to: string;
  page: number;
  size: number;
}

const ALLOCATIONS_KEY = ['admin', 'allocations'] as const;
const USERS_KEY = ['admin', 'users'] as const;

export function useAllocations(filters: AllocationFilters) {
  return useQuery({
    queryKey: [...ALLOCATIONS_KEY, filters],
    queryFn: async ({ signal }) => {
      const { data } = await api.get<AllocationPage>('/admin/allocations', {
        signal,
        params: {
          page: filters.page,
          size: filters.size,
          q: filters.q.trim() || undefined,
          agentId: filters.agentId || undefined,
          from: filters.from || undefined,
          to: filters.to || undefined,
        },
      });
      return data;
    },
    placeholderData: keepPreviousData,
  });
}

/** Agents for the pickers, with their float (balance). */
export function useAgents(status?: UserStatus) {
  return useQuery({
    queryKey: [...USERS_KEY, 'agents', status ?? 'ALL'],
    queryFn: async ({ signal }) => {
      const { data } = await api.get<UserPage>('/admin/users', {
        signal,
        params: { role: 'AGENT', status, size: 100 },
      });
      return data.items;
    },
  });
}

export function useAllocate() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async ({
      values,
      idempotencyKey,
    }: {
      values: AllocationFormValues;
      idempotencyKey: string;
    }) => {
      const { data } = await api.post<AllocationResult>(
        '/admin/allocations',
        values,
        { headers: { 'Idempotency-Key': idempotencyKey } },
      );
      return data;
    },
    // The history and every agent's float change together.
    onSuccess: () =>
      Promise.all([
        queryClient.invalidateQueries({ queryKey: ALLOCATIONS_KEY }),
        queryClient.invalidateQueries({ queryKey: USERS_KEY }),
      ]),
  });
}
