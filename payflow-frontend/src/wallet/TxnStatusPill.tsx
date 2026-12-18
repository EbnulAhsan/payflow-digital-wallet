import type { Transaction } from './walletApi';

const PILL: Record<Transaction['status'], string> = {
  COMPLETED: 'pf-pill-success',
  PENDING: 'pf-pill-warning',
  FAILED: 'pf-pill-danger',
};

// Keeps the API's status word, so the text matches the rest of the app.
export default function TxnStatusPill({
  status,
  className = '',
}: {
  status: Transaction['status'];
  className?: string;
}) {
  return (
    <span className={`pf-pill ${PILL[status]} ${className}`}>{status}</span>
  );
}
