import { Link } from 'react-router-dom';
import BalanceCard from '../wallet/BalanceCard';
import { TYPE_LABEL, signedAmount } from '../wallet/labels';
import { LoadError, Skeleton } from '../wallet/QueryStates';
import { useMe, useTransactions } from '../wallet/walletApi';

function RecentActivity() {
  const recent = useTransactions({ page: 1, size: 5 });

  if (recent.isError) {
    return (
      <LoadError error={recent.error} onRetry={() => void recent.refetch()} />
    );
  }

  if (!recent.data) {
    return (
      <div role="status" className="space-y-3 px-6 py-4">
        <span className="sr-only">Loading transactions…</span>
        <Skeleton className="h-8 w-full" />
        <Skeleton className="h-8 w-full" />
      </div>
    );
  }

  if (recent.data.items.length === 0) {
    return (
      <p className="px-6 py-8 text-center text-sm text-slate-600">
        No transactions yet.
      </p>
    );
  }

  return (
    <ul className="divide-y divide-slate-100 text-sm">
      {recent.data.items.map((row) => {
        const incoming = row.direction === 'IN';
        const other = incoming ? row.sender : row.receiver;
        return (
          <li
            key={row.reference}
            className="px-6 py-3.5 flex items-center justify-between gap-3"
          >
            <div className="flex items-center space-x-3">
              <div
                aria-hidden="true"
                className={`h-8 w-8 rounded-full flex items-center justify-center font-bold text-xs ${incoming ? 'bg-emerald-50 text-emerald-600' : 'bg-rose-50 text-rose-600'}`}
              >
                {incoming ? '↓' : '↑'}
              </div>
              <div>
                <p className="font-semibold text-slate-800 text-xs">
                  {TYPE_LABEL[row.type]} {incoming ? 'from' : 'to'} {other.name}
                </p>
                <p className="text-[11px] text-slate-600">{row.reference}</p>
              </div>
            </div>
            <div className="text-right">
              <p
                className={`font-bold text-xs ${incoming && row.status === 'COMPLETED' ? 'text-emerald-600' : 'text-slate-900'}`}
              >
                {signedAmount(row)}
              </p>
              <p className="text-[11px] text-slate-600">{row.status}</p>
            </div>
          </li>
        );
      })}
    </ul>
  );
}

export default function Dashboard() {
  const me = useMe();

  return (
    <>
      {/* Main Content */}
      <main className="max-w-6xl mx-auto px-4 sm:px-6 py-8 space-y-6">
        {/* Wallet Overview Card */}
        <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
          <BalanceCard
            label="Available Wallet Balance"
            className="md:col-span-2"
          >
            <div className="mt-6 flex flex-wrap items-center justify-between gap-2 border-t border-indigo-700/60 pt-4 text-xs text-indigo-200">
              {me.data ? (
                <>
                  <span>Wallet: {me.data.mobile}</span>
                  <span>Account: {me.data.fullName}</span>
                </>
              ) : me.isError ? (
                <span role="alert">
                  Your account details could not be loaded.
                </span>
              ) : (
                <>
                  <Skeleton className="h-4 w-32" />
                  <Skeleton className="h-4 w-32" />
                </>
              )}
            </div>
          </BalanceCard>

          {/* Quick Actions */}
          <div className="rounded-2xl bg-white p-6 shadow-sm border border-slate-200 flex flex-col justify-between">
            <h3 className="font-bold text-slate-900 text-sm mb-4">
              Quick Actions
            </h3>
            <div className="grid grid-cols-3 gap-2">
              <button className="flex flex-col items-center justify-center p-3 rounded-xl border border-slate-200 hover:border-indigo-600 hover:bg-indigo-50/50 transition-all text-center">
                <span className="text-lg">💸</span>
                <span className="text-[11px] font-semibold text-slate-700 mt-1">
                  Send
                </span>
              </button>
              <button className="flex flex-col items-center justify-center p-3 rounded-xl border border-slate-200 hover:border-indigo-600 hover:bg-indigo-50/50 transition-all text-center">
                <span className="text-lg">🛍️</span>
                <span className="text-[11px] font-semibold text-slate-700 mt-1">
                  Pay
                </span>
              </button>
              <button className="flex flex-col items-center justify-center p-3 rounded-xl border border-slate-200 hover:border-indigo-600 hover:bg-indigo-50/50 transition-all text-center">
                <span className="text-lg">🏧</span>
                <span className="text-[11px] font-semibold text-slate-700 mt-1">
                  Cash Out
                </span>
              </button>
            </div>
            <p className="text-[11px] text-slate-600 mt-4 text-center">
              Simulated BDT transactions
            </p>
          </div>
        </div>

        {/* Recent Transactions Table Preview */}
        <div className="rounded-2xl bg-white border border-slate-200 shadow-sm overflow-hidden">
          <div className="px-6 py-4 border-b border-slate-100 flex items-center justify-between">
            <h3 className="font-bold text-slate-900 text-sm">
              Recent Ledger Activity
            </h3>
            <Link
              to="/history"
              className="text-xs text-indigo-600 font-semibold hover:underline"
            >
              View All
            </Link>
          </div>

          <RecentActivity />
        </div>
      </main>
    </>
  );
}
