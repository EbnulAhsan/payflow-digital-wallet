import { Link } from 'react-router-dom';
import { dhakaDateTime } from '../admin/userStatus';
import Icon, { type IconName } from '../components/Icon';
import BalanceCard from '../wallet/BalanceCard';
import { TYPE_LABEL, signedAmount } from '../wallet/labels';
import { EmptyState, LoadError, Skeleton } from '../wallet/QueryStates';
import TxnStatusPill from '../wallet/TxnStatusPill';
import {
  useMe,
  useTransactions,
  type TransactionType,
} from '../wallet/walletApi';

type Tone = 'primary' | 'secondary' | 'tertiary' | 'success';

const QUICK_ACTIONS: {
  to: string;
  label: string;
  icon: IconName;
  tone: Tone;
}[] = [
  { to: '/send', label: 'Send money', icon: 'send', tone: 'primary' },
  { to: '/pay', label: 'Pay merchant', icon: 'store', tone: 'secondary' },
  {
    to: '/cash-outs',
    label: 'Approve cash-out',
    icon: 'cash-out',
    tone: 'tertiary',
  },
  { to: '/history', label: 'History', icon: 'history', tone: 'success' },
  { to: '/profile', label: 'Profile', icon: 'user', tone: 'primary' },
];

const TYPE_ICON: Record<TransactionType, IconName> = {
  ALLOCATION: 'banknote',
  CASH_IN: 'cash-in',
  SEND_MONEY: 'send',
  PAYMENT: 'store',
  CASH_OUT: 'cash-out',
};

const dhakaHour = new Intl.DateTimeFormat('en-GB', {
  hour: 'numeric',
  hourCycle: 'h23',
  timeZone: 'Asia/Dhaka',
});
const dhakaDate = new Intl.DateTimeFormat('en-GB', {
  weekday: 'long',
  day: 'numeric',
  month: 'long',
  year: 'numeric',
  timeZone: 'Asia/Dhaka',
});

function greeting(now: Date) {
  const hour = Number(dhakaHour.format(now));
  if (hour < 12) return 'Good morning';
  if (hour < 17) return 'Good afternoon';
  return 'Good evening';
}

function RecentActivity() {
  const recent = useTransactions({ page: 1, size: 5 });

  if (recent.isError) {
    return (
      <LoadError error={recent.error} onRetry={() => void recent.refetch()} />
    );
  }

  if (!recent.data) {
    return (
      <div role="status" className="space-y-4 py-2">
        <span className="sr-only">Loading transactions…</span>
        <Skeleton className="h-11 w-full" />
        <Skeleton className="h-11 w-full" />
        <Skeleton className="h-11 w-2/3" />
      </div>
    );
  }

  if (recent.data.items.length === 0) {
    return (
      <EmptyState
        text="No transactions yet."
        hint="Money you receive or send shows up here."
      />
    );
  }

  return (
    <ul>
      {recent.data.items.map((row) => {
        const incoming = row.direction === 'IN';
        const other = incoming ? row.sender : row.receiver;
        const completed = row.status === 'COMPLETED';
        return (
          <li key={row.reference} className="pf-tx-row">
            <span
              aria-hidden="true"
              className={`pf-tx-icon ${incoming ? 'pf-tone-success' : 'pf-tone-danger'}`}
            >
              <Icon name={TYPE_ICON[row.type]} size={18} />
            </span>
            <div className="min-w-0 flex-1">
              <p className="text-[15px] font-semibold leading-snug text-pf-text">
                {TYPE_LABEL[row.type]} {incoming ? 'from' : 'to'} {other.name}
              </p>
              <p className="pf-muted text-[13px] leading-snug">
                {dhakaDateTime.format(new Date(row.createdAt))}
                <span className="block font-mono text-xs sm:ml-2 sm:inline">
                  {row.reference}
                </span>
              </p>
            </div>
            <div className="flex flex-col items-end gap-1">
              <p
                className={`pf-amount text-[15px] ${incoming && completed ? 'pf-amount-in' : 'text-pf-text'}`}
              >
                {signedAmount(row)}
              </p>
              <TxnStatusPill status={row.status} />
            </div>
          </li>
        );
      })}
    </ul>
  );
}

export default function Dashboard() {
  const me = useMe();
  const now = new Date();
  const firstName = me.data?.fullName.split(/\s+/)[0];

  return (
    <main className="pf-container space-y-8 py-8">
      <header className="pf-rise">
        <h1 className="pf-page-title">
          {greeting(now)}
          {firstName ? `, ${firstName}` : ''}
        </h1>
        <p className="pf-muted mt-1 text-sm">{dhakaDate.format(now)}</p>
      </header>

      <div className="grid gap-8 lg:grid-cols-[minmax(0,420px)_1fr]">
        <div className="pf-rise pf-rise-1">
          <BalanceCard label="Available balance" holder={me.data?.fullName}>
            {me.isError && (
              <p role="alert" className="text-xs">
                Your account details could not be loaded.
              </p>
            )}
          </BalanceCard>
        </div>

        <section
          aria-labelledby="actions-heading"
          className="pf-rise pf-rise-2"
        >
          <h2 id="actions-heading" className="pf-section-title mb-4">
            Quick actions
          </h2>
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
            {QUICK_ACTIONS.map((action) => (
              <Link key={action.to} to={action.to} className="pf-action">
                <span
                  className={`pf-tile-icon pf-tone-${action.tone}`}
                  aria-hidden="true"
                >
                  <Icon name={action.icon} size={24} />
                </span>
                {action.label}
              </Link>
            ))}
          </div>
        </section>
      </div>

      <section
        aria-labelledby="recent-heading"
        className="pf-panel pf-rise pf-rise-3"
      >
        <div className="mb-2 flex items-center justify-between gap-3">
          <h2 id="recent-heading" className="pf-section-title">
            Recent transactions
          </h2>
          <Link
            to="/history"
            className="pf-link inline-flex min-h-[44px] items-center gap-1 text-sm"
          >
            View all
            <Icon name="chevron-right" size={16} />
          </Link>
        </div>
        <RecentActivity />
      </section>
    </main>
  );
}
