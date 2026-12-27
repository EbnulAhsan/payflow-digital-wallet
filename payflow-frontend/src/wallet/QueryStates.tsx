import type { ReactNode } from 'react';
import Icon, { type IconName } from '../components/Icon';
import { secondaryButton } from '../admin/formStyles';
import { problemMessage } from '../lib/problem';

export function Skeleton({ className }: { className: string }) {
  return <span aria-hidden="true" className={`pf-skeleton ${className}`} />;
}

export function LoadError({
  error,
  onRetry,
}: {
  error: unknown;
  onRetry: () => void;
}) {
  return (
    <div role="alert" className="space-y-3 px-4 py-6 text-center">
      <p className="text-sm text-rose-700">{problemMessage(error)}</p>
      <button type="button" onClick={onRetry} className={secondaryButton}>
        Try again
      </button>
    </div>
  );
}

// Shown where a list or table has no rows yet.
export function EmptyState({
  text,
  hint,
  icon = 'inbox',
  action,
}: {
  text: string;
  hint?: string;
  icon?: IconName;
  action?: ReactNode;
}) {
  return (
    <div className="pf-empty">
      <span className="pf-empty-icon" aria-hidden="true">
        <Icon name={icon} size={30} />
      </span>
      <p className="text-[15px] font-semibold text-pf-text">{text}</p>
      {hint && <p className="pf-muted max-w-sm text-sm">{hint}</p>}
      {action}
    </div>
  );
}
