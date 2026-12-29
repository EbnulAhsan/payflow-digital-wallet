import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { api } from '../lib/api';
import type { Role } from '../auth/types';

// Shapes of GET /admin/audit-logs (backend src/audit/audit-log.service.ts).

// Every action the backend writes (backend src/audit/audit.ts, BR-16).
export const AUDIT_ACTIONS = [
  'ACCOUNT_REGISTERED',
  'ACCOUNT_ACTIVATED',
  'ACCOUNT_REJECTED',
  'ACCOUNT_DEACTIVATED',
  'ACCOUNT_REACTIVATED',
  'ACCOUNT_UPDATED',
  'PROFILE_UPDATED',
  'ACCOUNT_LOCKED',
  'AGENT_CREATED',
  'PASSWORD_CHANGED',
  'FUND_ALLOCATED',
  'CASH_IN_COMPLETED',
  'SEND_MONEY_COMPLETED',
  'PAYMENT_COMPLETED',
  'CASHOUT_CANCELLED',
] as const;
export type AuditAction = (typeof AUDIT_ACTIONS)[number];

export type AuditEntityType = 'USER' | 'TRANSACTION' | 'CASHOUT_REQUEST';

export type AuditData = Record<string, unknown> | null;

export interface AuditLogItem {
  id: string;
  createdAt: string;
  action: AuditAction;
  // Null for changes the system made itself, such as a login lockout.
  actor: { id: string; fullName: string; mobile: string; role: Role } | null;
  entity: {
    type: AuditEntityType;
    id: string;
    label: string;
    user: { id: string; fullName: string; mobile: string } | null;
    reference: string | null;
  };
  before: AuditData;
  after: AuditData;
  ipAddress: string | null;
  requestId: string;
}

export interface AuditLogPage {
  items: AuditLogItem[];
  page: number;
  size: number;
  total: number;
  totalPages: number;
}

export interface AuditFilters {
  actor: string; // '' = anyone
  action: AuditAction | '';
  entity: string;
  from: string; // YYYY-MM-DD (Dhaka) or ''
  to: string;
  page: number;
  size: number;
}

export function useAuditLogs(filters: AuditFilters) {
  return useQuery({
    queryKey: ['admin', 'audit-logs', filters],
    queryFn: async ({ signal }) => {
      const { data } = await api.get<AuditLogPage>('/admin/audit-logs', {
        signal,
        params: {
          page: filters.page,
          size: filters.size,
          actor: filters.actor.trim() || undefined,
          action: filters.action || undefined,
          entity: filters.entity.trim() || undefined,
          from: filters.from || undefined,
          to: filters.to || undefined,
        },
      });
      return data;
    },
    placeholderData: keepPreviousData,
  });
}
