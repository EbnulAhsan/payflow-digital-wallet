import type { ReactNode } from 'react';
import { formatBdt } from '../lib/money';
import { Skeleton } from './QueryStates';
import { useWallet } from './walletApi';

// FR-WAL-02. A balance is shown only when the API sent one: while loading
// there is a skeleton, and after a failure there is no made-up 0.00.
export default function BalanceCard({
  label,
  className = '',
  children,
}: {
  label: string;
  className?: string;
  children?: ReactNode;
}) {
  const wallet = useWallet();

  return (
    <section
      aria-label={label}
      aria-busy={wallet.isPending}
      className={`flex flex-col justify-between rounded-2xl bg-gradient-to-r from-indigo-900 via-indigo-800 to-indigo-950 p-6 text-white shadow-lg ${className}`}
    >
      <div>
        <p className="text-xs font-semibold uppercase tracking-wider text-indigo-200">
          {label}
        </p>
        {wallet.data ? (
          <p className="mt-2 text-3xl font-extrabold tracking-tight sm:text-4xl">
            {formatBdt(wallet.data.balance)}{' '}
            <span className="text-xs font-normal text-indigo-200">BDT</span>
          </p>
        ) : wallet.isError ? (
          <div role="alert" className="mt-2 text-sm">
            <p>Your balance could not be loaded.</p>
            <button
              type="button"
              onClick={() => void wallet.refetch()}
              className="mt-2 rounded-lg border border-indigo-200 px-3 py-1.5 text-xs font-semibold hover:bg-indigo-700"
            >
              Try again
            </button>
          </div>
        ) : (
          <Skeleton className="mt-3 h-9 w-48" />
        )}
      </div>
      {children}
    </section>
  );
}
