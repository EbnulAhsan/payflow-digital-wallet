import { useState } from 'react';
import { secondaryButton } from '../admin/formStyles';
import { dhakaDateTime } from '../admin/userStatus';
import { formatBdt } from '../lib/money';
import { TYPE_LABEL, signedAmount } from './labels';
import { EmptyState, LoadError, Skeleton } from './QueryStates';
import TxnStatusPill from './TxnStatusPill';
import {
  useTransactions,
  type Party,
  type Transaction,
  type TransactionType,
} from './walletApi';

const PAGE_SIZE = 20;

const partyText = ({ name, walletNumber }: Party) =>
  walletNumber ? `${name} (${walletNumber})` : name;

const CELL: Record<string, (row: Transaction) => string> = {
  Reference: (row) => row.reference,
  'Date and time': (row) => dhakaDateTime.format(new Date(row.createdAt)),
  Type: (row) => TYPE_LABEL[row.type],
  Sender: (row) => partyText(row.sender),
  Payer: (row) => partyText(row.sender),
  Receiver: (row) => partyText(row.receiver),
  Amount: signedAmount,
  Direction: (row) => (row.direction === 'IN' ? 'In' : 'Out'),
  Status: (row) => row.status,
  'Balance after': (row) =>
    row.balanceAfter === null ? '—' : formatBdt(row.balanceAfter),
};

const RIGHT_ALIGNED = new Set(['Amount', 'Balance after']);

function amountColor(row: Transaction) {
  if (row.status !== 'COMPLETED') return 'text-pf-text';
  return row.direction === 'IN' ? 'pf-amount-in' : 'text-pf-text';
}

function Cell({ column, row }: { column: string; row: Transaction }) {
  if (column === 'Status') return <TxnStatusPill status={row.status} />;
  if (column === 'Reference')
    return <span className="font-mono text-xs">{row.reference}</span>;
  if (column === 'Amount')
    return (
      <span className={`pf-amount ${amountColor(row)}`}>
        {CELL.Amount(row)}
      </span>
    );
  if (column === 'Balance after')
    return <span className="tabular-nums">{CELL[column](row)}</span>;
  return <>{CELL[column](row)}</>;
}

// FR-HIS-01: the caller's own transactions, newest first.
export default function TransactionTable({
  title,
  columns,
  type,
}: {
  title: string;
  columns: string[];
  type?: TransactionType;
}) {
  const [page, setPage] = useState(1);
  const history = useTransactions({ page, size: PAGE_SIZE, type });
  const data = history.data;

  return (
    <section aria-busy={history.isFetching} className="pf-table-wrap">
      <table className="min-w-full text-left text-sm">
        <caption className="sr-only">{title}</caption>
        <thead className="bg-slate-50 text-xs uppercase text-slate-700">
          <tr>
            {columns.map((column) => (
              <th
                key={column}
                scope="col"
                className={`px-4 py-3 font-semibold tracking-wider ${RIGHT_ALIGNED.has(column) ? 'text-right' : ''}`}
              >
                {column}
              </th>
            ))}
          </tr>
        </thead>
        <tbody className="divide-y divide-slate-100">
          {data?.items.map((row) => (
            <tr
              key={row.reference}
              className="transition-colors hover:bg-slate-50"
            >
              {columns.map((column) => (
                <td
                  key={column}
                  className={`whitespace-nowrap px-4 py-3 ${RIGHT_ALIGNED.has(column) ? 'text-right' : ''}`}
                >
                  <Cell column={column} row={row} />
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>

      {history.isError ? (
        <LoadError
          error={history.error}
          onRetry={() => void history.refetch()}
        />
      ) : !data ? (
        <div role="status" className="space-y-3 px-4 py-4">
          <span className="sr-only">Loading transactions…</span>
          <Skeleton className="h-4 w-full" />
          <Skeleton className="h-4 w-full" />
          <Skeleton className="h-4 w-2/3" />
        </div>
      ) : data.items.length === 0 ? (
        <EmptyState text="No transactions yet." />
      ) : data.totalPages > 1 ? (
        <div className="flex items-center justify-between border-t border-slate-100 px-4 py-3 text-xs text-slate-700">
          <button
            type="button"
            disabled={page <= 1}
            onClick={() => setPage(page - 1)}
            className={`${secondaryButton} px-3 py-1.5 text-xs`}
          >
            Previous
          </button>
          <span>
            Page {data.page} of {data.totalPages} ({data.total} transactions)
          </span>
          <button
            type="button"
            disabled={page >= data.totalPages}
            onClick={() => setPage(page + 1)}
            className={`${secondaryButton} px-3 py-1.5 text-xs`}
          >
            Next
          </button>
        </div>
      ) : null}
    </section>
  );
}
