import { secondaryButton } from '../admin/formStyles';
import { problemMessage } from '../lib/problem';

export function Skeleton({ className }: { className: string }) {
  return (
    <span
      aria-hidden="true"
      className={`block animate-pulse rounded bg-slate-300/60 ${className}`}
    />
  );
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
      <p className="text-sm text-rose-800">{problemMessage(error)}</p>
      <button type="button" onClick={onRetry} className={secondaryButton}>
        Try again
      </button>
    </div>
  );
}
