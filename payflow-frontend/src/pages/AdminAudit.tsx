import { useState, type FormEvent, type ReactNode } from 'react';
import {
  AUDIT_ACTIONS,
  useAuditLogs,
  type AuditAction,
  type AuditData,
  type AuditFilters,
  type AuditLogItem,
} from '../admin/auditApi';
import {
  ACTION_LABEL,
  ACTION_TONE,
  ENTITY_LABEL,
  changedKeys,
  dhakaTimestamp,
  fieldsOf,
} from '../admin/auditFormat';
import {
  focusRing,
  inputClass,
  labelClass,
  primaryButton,
  secondaryButton,
} from '../admin/formStyles';
import Modal from '../components/Modal';
import { problemMessage } from '../lib/problem';

const PAGE_SIZE = 20;
const NO_FILTERS: AuditFilters = {
  actor: '',
  action: '',
  entity: '',
  from: '',
  to: '',
  page: 1,
  size: PAGE_SIZE,
};
// How many fields a Before or After cell shows before "+N more".
const SUMMARY_FIELDS = 3;

const COLUMNS = [
  'Time (Dhaka)',
  'Actor',
  'Action',
  'Entity',
  'Before',
  'After',
];

const ROLE_LABEL: Record<string, string> = {
  ADMIN: 'Admin',
  AGENT: 'Agent',
  CUSTOMER: 'Customer',
  MERCHANT: 'Merchant',
};

// FR-ADM-07: every administrative action and state change (BR-16), filtered
// by actor, action, entity and date, with its before and after states.
export default function AdminAudit() {
  // What the form shows, and what was last searched for.
  const [draft, setDraft] = useState<AuditFilters>(NO_FILTERS);
  const [filters, setFilters] = useState<AuditFilters>(NO_FILTERS);
  const [selected, setSelected] = useState<AuditLogItem | null>(null);
  const logs = useAuditLogs(filters);
  const page = logs.data;

  const edit = (next: Partial<AuditFilters>) =>
    setDraft((current) => ({ ...current, ...next }));
  const search = (event: FormEvent) => {
    event.preventDefault();
    setFilters({ ...draft, page: 1 });
  };
  const reset = () => {
    setDraft(NO_FILTERS);
    setFilters(NO_FILTERS);
  };
  const goTo = (target: number) =>
    setFilters((current) => ({ ...current, page: target }));
  const filtered = (['actor', 'action', 'entity', 'from', 'to'] as const).some(
    (key) => filters[key] !== '',
  );
  const dirty = (['actor', 'action', 'entity', 'from', 'to'] as const).some(
    (key) => draft[key] !== '',
  );

  return (
    <main className="mx-auto max-w-7xl space-y-5 px-4 py-6 sm:px-6 sm:py-8">
      <header>
        <h1 className="text-xl font-bold text-slate-900">Audit trail</h1>
        <p className="mt-1 text-sm text-slate-600">
          Every administrative action and account change, newest first. Rows are
          never edited or deleted.
        </p>
      </header>

      <form
        role="search"
        aria-label="Filter the audit trail"
        onSubmit={search}
        className="grid gap-3 rounded-2xl border border-slate-200 bg-white p-4 shadow-sm sm:grid-cols-2 lg:grid-cols-6"
      >
        <div className="lg:col-span-2">
          <label htmlFor="audit-actor" className={labelClass}>
            Actor
          </label>
          <input
            id="audit-actor"
            type="search"
            value={draft.actor}
            onChange={(event) => edit({ actor: event.target.value })}
            placeholder="Name, mobile or ID"
            aria-describedby="audit-actor-hint"
            maxLength={100}
            className={inputClass}
          />
          <p id="audit-actor-hint" className="mt-1 text-xs text-slate-600">
            Type “System” for automatic changes such as lockouts.
          </p>
        </div>
        <div className="lg:col-span-2">
          <label htmlFor="audit-action" className={labelClass}>
            Action
          </label>
          <select
            id="audit-action"
            value={draft.action}
            onChange={(event) =>
              edit({ action: event.target.value as AuditAction | '' })
            }
            className={inputClass}
          >
            <option value="">All actions</option>
            {AUDIT_ACTIONS.map((action) => (
              <option key={action} value={action}>
                {ACTION_LABEL[action]}
              </option>
            ))}
          </select>
        </div>
        <div className="lg:col-span-2">
          <label htmlFor="audit-entity" className={labelClass}>
            Entity
          </label>
          <input
            id="audit-entity"
            type="search"
            value={draft.entity}
            onChange={(event) => edit({ entity: event.target.value })}
            placeholder="Name, mobile, ID or PF- reference"
            maxLength={100}
            className={inputClass}
          />
        </div>
        <div className="lg:col-span-2">
          <label htmlFor="audit-from" className={labelClass}>
            From date
          </label>
          <input
            id="audit-from"
            type="date"
            value={draft.from}
            max={draft.to || undefined}
            onChange={(event) => edit({ from: event.target.value })}
            className={inputClass}
          />
        </div>
        <div className="lg:col-span-2">
          <label htmlFor="audit-to" className={labelClass}>
            To date
          </label>
          <input
            id="audit-to"
            type="date"
            value={draft.to}
            min={draft.from || undefined}
            onChange={(event) => edit({ to: event.target.value })}
            className={inputClass}
          />
        </div>
        <div className="flex items-end gap-2 sm:col-span-2 lg:col-span-2">
          <button type="submit" className={`${primaryButton} flex-1`}>
            Search
          </button>
          <button
            type="button"
            onClick={reset}
            disabled={!dirty && !filtered}
            className={`${secondaryButton} flex-1`}
          >
            Reset
          </button>
        </div>
      </form>

      <section
        aria-label="Audit log entries"
        aria-busy={logs.isFetching}
        className="rounded-2xl border border-slate-200 bg-white shadow-sm"
      >
        {logs.isPending ? (
          <LoadingRows />
        ) : logs.isError ? (
          <div role="alert" className="space-y-3 px-4 py-8 text-center">
            <p className="text-sm text-rose-800">
              {problemMessage(logs.error)}
            </p>
            <button
              type="button"
              onClick={() => void logs.refetch()}
              className={secondaryButton}
            >
              Try again
            </button>
          </div>
        ) : page && page.items.length === 0 ? (
          <div className="px-4 py-10 text-center">
            <p className="font-semibold text-slate-900">No audit entries</p>
            <p className="mt-1 text-sm text-slate-600">
              {filtered
                ? 'Nothing matches these filters. Try a wider date range or fewer filters.'
                : 'Administrative actions and account changes will appear here.'}
            </p>
          </div>
        ) : page ? (
          <>
            {/* Phones (360 px and up): one card per entry. */}
            <ul className="divide-y divide-slate-200 md:hidden">
              {page.items.map((item) => (
                <li key={item.id} className="space-y-2 px-4 py-3">
                  <div className="flex items-start justify-between gap-3">
                    <ActionPill action={item.action} />
                    <time
                      dateTime={item.createdAt}
                      className="text-xs tabular-nums text-slate-600"
                    >
                      {dhakaTimestamp.format(new Date(item.createdAt))}
                    </time>
                  </div>
                  <p className="text-sm text-slate-900">
                    <EntityText item={item} />
                  </p>
                  <p className="text-xs text-slate-600">
                    by <ActorText item={item} />
                  </p>
                  <button
                    type="button"
                    onClick={() => setSelected(item)}
                    className={`text-sm font-semibold text-indigo-700 underline-offset-2 hover:underline ${focusRing} rounded`}
                  >
                    View details
                  </button>
                </li>
              ))}
            </ul>

            {/* Tablets and desktops: a table. */}
            <div className="hidden overflow-x-auto md:block">
              <table className="min-w-full text-left text-sm">
                <caption className="sr-only">
                  Audit trail, page {page.page} of{' '}
                  {Math.max(page.totalPages, 1)}
                </caption>
                <thead className="bg-slate-50 text-xs uppercase text-slate-700">
                  <tr>
                    {COLUMNS.map((column) => (
                      <th
                        key={column}
                        scope="col"
                        className="whitespace-nowrap px-4 py-3"
                      >
                        {column}
                      </th>
                    ))}
                    <th scope="col" className="px-4 py-3">
                      <span className="sr-only">Details</span>
                    </th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200 align-top">
                  {page.items.map((item) => {
                    const changed = changedKeys(item.before, item.after);
                    return (
                      <tr key={item.id}>
                        <td className="whitespace-nowrap px-4 py-3 tabular-nums text-slate-900">
                          <time dateTime={item.createdAt}>
                            {dhakaTimestamp.format(new Date(item.createdAt))}
                          </time>
                        </td>
                        <td className="px-4 py-3">
                          <ActorCell item={item} />
                        </td>
                        <td className="px-4 py-3">
                          <ActionPill action={item.action} />
                        </td>
                        <td className="max-w-[14rem] px-4 py-3">
                          <p className="text-xs font-semibold uppercase tracking-wide text-slate-600">
                            {ENTITY_LABEL[item.entity.type]} #{item.entity.id}
                          </p>
                          <p className="break-words text-slate-900">
                            {item.entity.label}
                          </p>
                        </td>
                        <td className="max-w-[14rem] px-4 py-3">
                          <DataSummary data={item.before} changed={changed} />
                        </td>
                        <td className="max-w-[14rem] px-4 py-3">
                          <DataSummary data={item.after} changed={changed} />
                        </td>
                        <td className="px-4 py-3 text-right">
                          <button
                            type="button"
                            onClick={() => setSelected(item)}
                            aria-label={`View details of ${ACTION_LABEL[item.action]} on ${item.entity.label}`}
                            className={`${secondaryButton} whitespace-nowrap px-3 py-1.5`}
                          >
                            View
                          </button>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </>
        ) : null}

        {page && (
          <nav
            aria-label="Pagination"
            className="flex flex-wrap items-center justify-between gap-3 border-t border-slate-200 px-4 py-3 text-sm"
          >
            <p className="text-slate-700">
              {page.total} {page.total === 1 ? 'entry' : 'entries'}
            </p>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => goTo(filters.page - 1)}
                disabled={filters.page <= 1}
                className={`${secondaryButton} px-3 py-1.5`}
              >
                Previous
              </button>
              <span className="text-slate-700">
                Page {filters.page} of {Math.max(page.totalPages, 1)}
              </span>
              <button
                type="button"
                onClick={() => goTo(filters.page + 1)}
                disabled={filters.page >= page.totalPages}
                className={`${secondaryButton} px-3 py-1.5`}
              >
                Next
              </button>
            </div>
          </nav>
        )}
      </section>

      {selected && (
        <DetailsDialog item={selected} onClose={() => setSelected(null)} />
      )}
    </main>
  );
}

function ActionPill({ action }: { action: AuditAction }) {
  return (
    <span
      className={`inline-block whitespace-nowrap rounded-full px-2.5 py-0.5 text-xs font-semibold ${ACTION_TONE[action] ?? 'bg-slate-200 text-slate-900'}`}
    >
      {ACTION_LABEL[action] ?? action}
    </span>
  );
}

function RoleBadge({ role }: { role: string }) {
  return (
    <span className="ml-1.5 inline-block rounded border border-slate-300 px-1.5 text-[11px] font-semibold uppercase tracking-wide text-slate-700">
      {ROLE_LABEL[role] ?? role}
    </span>
  );
}

function ActorText({ item }: { item: AuditLogItem }) {
  return item.actor ? (
    <>
      {item.actor.fullName}
      <RoleBadge role={item.actor.role} />
    </>
  ) : (
    <span className="italic">System</span>
  );
}

function ActorCell({ item }: { item: AuditLogItem }) {
  return (
    <div title={item.ipAddress ? `IP ${item.ipAddress}` : 'IP not recorded'}>
      <p className="whitespace-nowrap font-semibold text-slate-900">
        <ActorText item={item} />
      </p>
      {item.actor ? (
        <p className="text-xs text-slate-600">{item.actor.mobile}</p>
      ) : (
        <p className="text-xs text-slate-600">Automatic</p>
      )}
    </div>
  );
}

function EntityText({ item }: { item: AuditLogItem }) {
  return (
    <>
      <span className="font-semibold">{ENTITY_LABEL[item.entity.type]}</span>{' '}
      {item.entity.label}
    </>
  );
}

function DataSummary({
  data,
  changed,
}: {
  data: AuditData;
  changed: Set<string>;
}) {
  const fields = fieldsOf(data);
  if (fields.length === 0) {
    return <span className="text-slate-500">—</span>;
  }
  // Changed fields first: they are what the row is about.
  const ordered = [
    ...fields.filter((field) => changed.has(field.key)),
    ...fields.filter((field) => !changed.has(field.key)),
  ];
  const shown = ordered.slice(0, SUMMARY_FIELDS);
  const hidden = ordered.length - shown.length;
  return (
    <dl className="space-y-0.5 text-xs">
      {shown.map((field) => (
        <div key={field.key} className="flex flex-wrap gap-x-1">
          <dt className="text-slate-600">{field.label}:</dt>
          <dd
            className={`break-words ${changed.has(field.key) ? 'font-semibold text-slate-900' : 'text-slate-700'}`}
          >
            {field.value}
          </dd>
        </div>
      ))}
      {hidden > 0 && (
        <div className="text-slate-600">
          <dt className="sr-only">More</dt>
          <dd>+{hidden} more</dd>
        </div>
      )}
    </dl>
  );
}

function DetailsDialog({
  item,
  onClose,
}: {
  item: AuditLogItem;
  onClose: () => void;
}) {
  const changed = changedKeys(item.before, item.after);
  const rows: [string, ReactNode][] = [
    [
      'Time (Dhaka)',
      <time key="time" dateTime={item.createdAt}>
        {dhakaTimestamp.format(new Date(item.createdAt))}
      </time>,
    ],
    ['Action', <ActionPill key="action" action={item.action} />],
    [
      'Actor',
      item.actor
        ? `${item.actor.fullName} (${ROLE_LABEL[item.actor.role] ?? item.actor.role}) · ${item.actor.mobile} · ID ${item.actor.id}`
        : 'System (automatic change)',
    ],
    [
      'Entity',
      `${ENTITY_LABEL[item.entity.type]} #${item.entity.id} · ${item.entity.label}`,
    ],
    ['IP address', item.ipAddress ?? 'Not recorded'],
    [
      'Request ID',
      <code key="request" className="break-all font-mono text-xs">
        {item.requestId}
      </code>,
    ],
  ];

  return (
    <Modal
      title="Audit entry"
      description={`${ACTION_LABEL[item.action]} · entry #${item.id}`}
      onClose={onClose}
    >
      {/* The dialog itself scrolls; no inner scroll box, so nothing is
          clipped at the top of the cards. */}
      <div className="space-y-5">
        <div className="space-y-3">
          <DataPanel title="Before" data={item.before} changed={changed} />
          <DataPanel title="After" data={item.after} changed={changed} />
        </div>

        <dl className="grid gap-x-4 gap-y-2 border-t border-slate-200 pt-4 text-sm sm:grid-cols-[7.5rem_1fr]">
          {rows.map(([label, value]) => (
            <div key={label} className="contents">
              <dt className="font-semibold text-slate-700">{label}</dt>
              <dd className="min-w-0 break-words text-slate-900">{value}</dd>
            </div>
          ))}
        </dl>

        <div className="flex justify-end">
          <button type="button" onClick={onClose} className={secondaryButton}>
            Close
          </button>
        </div>
      </div>
    </Modal>
  );
}

function DataPanel({
  title,
  data,
  changed,
}: {
  title: string;
  data: AuditData;
  changed: Set<string>;
}) {
  const fields = fieldsOf(data);
  return (
    <section
      aria-label={title}
      className="overflow-hidden rounded-xl border border-slate-200 bg-white"
    >
      <h3 className="border-b border-slate-200 bg-slate-50 px-4 py-2 text-xs font-semibold uppercase leading-5 tracking-wide text-slate-700">
        {title}
      </h3>
      {fields.length === 0 ? (
        <p className="px-4 py-3 text-sm text-slate-600">
          Nothing (no prior state)
        </p>
      ) : (
        <dl className="grid grid-cols-[minmax(0,9rem)_minmax(0,1fr)] gap-x-3 gap-y-2 px-4 py-3 text-sm">
          {fields.map((field) => (
            <div key={field.key} className="contents">
              <dt className="text-slate-600">{field.label}</dt>
              <dd
                className={`min-w-0 break-words ${changed.has(field.key) ? 'font-semibold text-slate-900' : 'text-slate-800'}`}
              >
                {field.value}
                {changed.has(field.key) && (
                  <span className="sr-only"> (changed)</span>
                )}
              </dd>
            </div>
          ))}
        </dl>
      )}
    </section>
  );
}

function LoadingRows() {
  return (
    <div className="space-y-3 px-4 py-4" aria-label="Loading audit trail">
      <p className="sr-only">Loading audit trail…</p>
      {Array.from({ length: 6 }, (_, index) => (
        <div
          key={index}
          aria-hidden="true"
          className="grid grid-cols-6 gap-4 motion-safe:animate-pulse"
        >
          {Array.from({ length: 6 }, (_, cell) => (
            <div key={cell} className="h-4 rounded bg-slate-200" />
          ))}
        </div>
      ))}
    </div>
  );
}
