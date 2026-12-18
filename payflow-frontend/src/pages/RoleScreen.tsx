import { useLocation } from 'react-router-dom';
import Icon, { type IconName } from '../components/Icon';
import BalanceCard from '../wallet/BalanceCard';
import { EmptyState } from '../wallet/QueryStates';
import TransactionTable from '../wallet/TransactionTable';
import { SCREENS } from './screens';

// FR-DSH-01 to FR-DSH-05 headline figures. The dashboard API is not
// connected yet, so each card shows a dash, never an invented number.
const ADMIN_KPIS: { label: string; icon: IconName; tone: string }[] = [
  { label: 'Platform counts', icon: 'users', tone: 'pf-tone-primary' },
  { label: 'Total volume (৳)', icon: 'banknote', tone: 'pf-tone-secondary' },
  { label: 'Active users', icon: 'shield-check', tone: 'pf-tone-success' },
  { label: 'Failed transactions', icon: 'alert', tone: 'pf-tone-tertiary' },
];

const isReferenceField = (field: string) =>
  field.startsWith('Transaction reference');

// One layout for every role screen in SRS 5.4. It shows the SRS fields or
// columns; balances and history come from the API, the rest show an empty
// state until the matching API is connected.
export default function RoleScreen() {
  const { pathname } = useLocation();
  const spec = SCREENS[pathname];

  if (!spec) {
    return (
      <main className="pf-container py-8">
        <h1 className="pf-page-title">Page not found</h1>
      </main>
    );
  }

  return (
    <main className="pf-container space-y-7 py-8">
      <header className="pf-rise">
        <h1 className="pf-page-title">{spec.title}</h1>
        <p className="pf-text-2 mt-2 text-[15px]">{spec.summary}</p>
        <p className="pf-badge mt-3 !text-xs">Requirement: {spec.fr}</p>
      </header>

      {pathname === '/admin' && (
        <section
          aria-label="Summary"
          className="pf-rise pf-rise-1 grid grid-cols-2 gap-4 lg:grid-cols-4"
        >
          {ADMIN_KPIS.map((kpi) => (
            <div key={kpi.label} className="pf-panel !p-5">
              <span
                className={`pf-tile-icon h-11 w-11 ${kpi.tone}`}
                aria-hidden="true"
              >
                <Icon name={kpi.icon} size={22} />
              </span>
              <p className="pf-muted mt-4 text-xs font-semibold uppercase tracking-wider">
                {kpi.label}
              </p>
              <p className="pf-display mt-1 text-3xl text-pf-text">—</p>
              <p className="pf-muted mt-1 text-xs">No data yet</p>
            </div>
          ))}
        </section>
      )}

      {spec.balanceLabel && (
        <div className="pf-rise pf-rise-1">
          <BalanceCard label={spec.balanceLabel} />
        </div>
      )}

      {spec.fields && (
        <form
          aria-label={spec.title}
          onSubmit={(event) => event.preventDefault()}
          className="pf-panel pf-rise pf-rise-1 max-w-lg space-y-5"
        >
          {spec.fields.map((field) =>
            isReferenceField(field) ? (
              <label key={field} className="block">
                <span className="pf-label">{field}</span>
                <span className="relative block">
                  <Icon
                    name="search"
                    className="pf-muted pointer-events-none absolute left-4 top-1/2 -translate-y-1/2"
                  />
                  <input
                    disabled
                    placeholder="PF-YYYYMMDD-XXXXXXXX"
                    className="pf-input font-mono tracking-wide"
                    style={{ paddingLeft: 48 }}
                  />
                </span>
                <span className="pf-muted mt-2 block text-xs">
                  Format:{' '}
                  <span className="font-mono">PF-YYYYMMDD-XXXXXXXX</span>
                </span>
              </label>
            ) : (
              <label key={field} className="block">
                <span className="pf-label">{field}</span>
                <input disabled className="pf-input" />
              </label>
            ),
          )}
          <p role="note" className="pf-note">
            <Icon name="info" size={18} />
            This form opens when the transaction API is connected.
          </p>
        </form>
      )}

      {spec.columns && spec.history && (
        <div className="pf-rise pf-rise-2">
          <TransactionTable
            key={pathname}
            title={spec.title}
            columns={spec.columns}
            type={spec.history.type}
          />
        </div>
      )}

      {spec.columns && !spec.history && (
        <section className="pf-table-wrap pf-rise pf-rise-2">
          <table className="min-w-full text-left text-sm">
            <caption className="sr-only">{spec.title}</caption>
            <thead className="bg-slate-50 text-xs uppercase tracking-wider text-slate-700">
              <tr>
                {spec.columns.map((column) => (
                  <th key={column} scope="col" className="px-4 py-3">
                    {column}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              <tr>
                <td colSpan={spec.columns.length}>
                  <EmptyState text="No data yet." />
                </td>
              </tr>
            </tbody>
          </table>
        </section>
      )}
    </main>
  );
}
