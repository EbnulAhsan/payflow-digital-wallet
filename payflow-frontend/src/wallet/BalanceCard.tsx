import { useContext, useState, type ReactNode } from 'react';
import { AuthContext } from '../auth/authContext';
import Icon from '../components/Icon';
import { formatBdt } from '../lib/money';
import { Skeleton } from './QueryStates';
import { useWallet } from './walletApi';

const HIDE_KEY = 'payflow-balance-hidden';

function readHidden(): boolean {
  try {
    return localStorage.getItem(HIDE_KEY) === 'true';
  } catch {
    return false;
  }
}

// "•••• 2333": only the last four digits of the wallet number.
const masked = (walletNumber: string) => `•••• ${walletNumber.slice(-4)}`;

// FR-WAL-02. A balance is shown only when the API sent one: while loading
// there is a skeleton, and after a failure there is no made-up 0.00.
export default function BalanceCard({
  label,
  className = '',
  holder: holderName,
  children,
}: {
  label: string;
  className?: string;
  // Account holder shown on the card; defaults to the signed-in user.
  holder?: string;
  children?: ReactNode;
}) {
  const wallet = useWallet();
  // Read directly, so the card also renders where no AuthProvider is mounted.
  const sessionName = useContext(AuthContext)?.user?.fullName;
  const holder = holderName ?? sessionName;
  const [hidden, setHidden] = useState(readHidden);

  const toggle = () => {
    setHidden((value) => {
      try {
        localStorage.setItem(HIDE_KEY, String(!value));
      } catch {
        // Not saved; it still toggles for this visit.
      }
      return !value;
    });
  };

  return (
    <section
      aria-label={label}
      aria-busy={wallet.isPending}
      className={`pf-wallet-card pf-wide pf-calm ${className}`}
    >
      <div className="flex items-start justify-between">
        <span className="pf-display text-lg">PayFlow</span>
        <Icon name="contactless" size={24} />
      </div>

      <div>
        <div className="flex items-center justify-between gap-3">
          <p className="text-xs font-semibold uppercase tracking-[0.12em] text-white/85">
            {label}
          </p>
          {wallet.data && (
            <button
              type="button"
              onClick={toggle}
              aria-label={hidden ? 'Show balance' : 'Hide balance'}
              aria-pressed={hidden}
              className="pf-wallet-eye"
            >
              <Icon name={hidden ? 'eye-off' : 'eye'} />
            </button>
          )}
        </div>
        {wallet.data ? (
          <p className="pf-wallet-amount mt-1">
            {hidden ? '৳ ••••••' : formatBdt(wallet.data.balance)}
          </p>
        ) : wallet.isError ? (
          <div role="alert" className="mt-2 text-sm">
            <p>Your balance could not be loaded.</p>
            <button
              type="button"
              onClick={() => void wallet.refetch()}
              className="pf-btn mt-3 min-h-[44px] border border-white/60 bg-white/15 px-4 text-sm text-white hover:bg-white/25"
            >
              Try again
            </button>
          </div>
        ) : (
          <Skeleton className="mt-2 h-10 w-48 !bg-white/25 !bg-none" />
        )}
      </div>

      <div className="flex items-end justify-between gap-3">
        <div className="flex items-center gap-3">
          <span className="pf-chip-gold" aria-hidden="true" />
          <div className="min-w-0 text-sm">
            {wallet.data && (
              <p className="font-mono tracking-[0.14em] text-white/95">
                {masked(wallet.data.walletNumber)}
              </p>
            )}
            {holder && (
              <p className="truncate text-xs text-white/80">{holder}</p>
            )}
          </div>
        </div>
        <span className="pf-wallet-tag">WALLET</span>
      </div>

      {children && <div className="relative text-white/90">{children}</div>}
    </section>
  );
}
