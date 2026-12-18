import { STATUS_LABEL } from './userStatus';
import type { UserStatus } from './usersApi';

// Colour pairs from the PayFlow tokens that pass WCAG 2.1 AA (4.5:1).
const STATUS_BADGE: Record<UserStatus, string> = {
  PENDING: 'pf-pill-warning',
  ACTIVE: 'pf-pill-success',
  INACTIVE: 'pf-pill-danger',
  REJECTED: 'pf-pill-danger',
};

export default function StatusBadge({ status }: { status: UserStatus }) {
  return (
    <span className={`pf-pill ${STATUS_BADGE[status]}`}>
      {STATUS_LABEL[status]}
    </span>
  );
}
