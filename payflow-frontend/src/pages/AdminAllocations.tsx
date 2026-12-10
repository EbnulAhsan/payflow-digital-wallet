import { useEffect, useState } from 'react';
import AllocateFundsModal from '../admin/AllocateFundsModal';
import {
  useAgents,
  useAllocations,
  type AllocationFilters,
  type AllocationItem,
} from '../admin/allocationsApi';
import {
  focusRing,
  inputClass,
  labelClass,
  primaryButton,
  secondaryButton,
} from '../admin/formStyles';
import { dhakaDateTime } from '../admin/userStatus';
import { formatBdt } from '../lib/money';
import { problemMessage } from '../lib/problem';

const PAGE_SIZE = 20;
const SEARCH_DELAY_MS = 300;
const NO_FILTERS: AllocationFilters = {
  q: '',
  agentId: '',
  from: '',
  to: '',
  page: 1,
  size: PAGE_SIZE,
};

// Text and background pairs that pass WCAG 2.1 AA contrast.
const STATUS_PILL: Record<AllocationItem['status'], string> = {
  COMPLETED: 'bg-emerald-100 text-emerald-900',
  FAILED: 'bg-rose-100 text-rose-900',
};

// "-200000.00" -> "−৳ 200,000.00" (the treasury is negative, BR-03).
function signedBdt(amount: string): string {
  return amount.startsWith('-')
    ? `−${formatBdt(amount.slice(1))}`
    : formatBdt(amount);
}

const COLUMNS = [
  'Reference',
  'Date & Time (Dhaka)',
  'Agent',
  'Reason / Note',
  'Amount (৳)',
  'Allocated By',
  'Status',
];

// FR-ADM-05: allocate treasury funds to agents and review every allocation
// by agent and date.
export default function AdminAllocations() {
  const [filters, setFilters] = useState<AllocationFilters>(NO_FILTERS);
  // What the search box shows; it reaches the filters once typing pauses.
  const [search, setSearch] = useState('');
  const [dialogOpen, setDialogOpen] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const allocations = useAllocations(filters);
  const agents = useAgents();

  useEffect(() => {
    if (!notice) return;
    const timer = window.setTimeout(() => setNotice(null), 8000);
    return () => window.clearTimeout(timer);
  }, [notice]);

  const changeFilters = (next: Partial<AllocationFilters>) =>
    setFilters((current) => ({ ...current, page: 1, ...next }));

  useEffect(() => {
    const q = search.trim();
    if (q === filters.q) return;
    const timer = window.setTimeout(
      () => setFilters((current) => ({ ...current, page: 1, q })),
      SEARCH_DELAY_MS,
    );
    return () => window.clearTimeout(timer);
  }, [search, filters.q]);

  const resetFilters = () => {
    setSearch('');
    setFilters(NO_FILTERS);
  };
  const filtered =
    search.trim() !== '' ||
    filters.q !== '' ||
    filters.agentId !== '' ||
    filters.from !== '' ||
    filters.to !== '';
  const page = allocations.data;

  return (
    <main className="mx-auto max-w-6xl space-y-5 px-4 py-6 sm:px-6 sm:py-8">
      <header className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="text-xl font-bold text-slate-900">Allocations</h1>
          <p className="mt-1 text-sm text-slate-600">
            Move simulated BDT from the treasury to agents, and review every
            allocation.
          </p>
        </div>
        <button
          type="button"
          onClick={() => setDialogOpen(true)}
          className={primaryButton}
        >
          Allocate funds
        </button>
      </header>

      <div aria-live="polite" aria-atomic="true">
        {notice && (
          <div
            role="status"
            className="flex items-start justify-between gap-3 rounded-lg border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm text-emerald-900"
          >
            <span>{notice}</span>
            <button
              type="button"
              onClick={() => setNotice(null)}
              aria-label="Dismiss message"
              className={`shrink-0 rounded px-1 font-bold ${focusRing}`}
            >
              ×
            </button>
          </div>
        )}
      </div>

      {page && (
        <section
          aria-label="Treasury"
          className="rounded-2xl bg-indigo-900 p-5 text-white shadow-lg"
        >
          <p className="text-xs font-semibold uppercase tracking-wider text-indigo-200">
            Treasury balance
          </p>
          <p className="mt-1 text-2xl font-extrabold tabular-nums sm:text-3xl">
            {signedBdt(page.treasuryBalance)}
          </p>
          <p className="mt-1 text-xs text-indigo-200">
            The minus of all money issued to agents (BR-03).
          </p>
        </section>
      )}

      <section
        aria-label="Filters"
        className="grid gap-3 rounded-2xl border border-slate-200 bg-white p-4 shadow-sm sm:grid-cols-2 lg:grid-cols-[2fr_1fr_1fr_auto]"
      >
        <div className="sm:col-span-2 lg:col-span-4">
          <label htmlFor="filter-search" className={labelClass}>
            Search
          </label>
          <input
            id="filter-search"
            type="search"
            value={search}
            onChange={(event) => setSearch(event.target.value)}
            onKeyDown={(event) => {
              // Enter searches at once, without waiting for the pause.
              if (event.key === 'Enter') {
                changeFilters({ q: search.trim() });
              }
            }}
            maxLength={100}
            placeholder="Reference, agent name, mobile or note"
            autoComplete="off"
            className={inputClass}
          />
        </div>
        <div>
          <label htmlFor="filter-agent" className={labelClass}>
            Agent
          </label>
          <select
            id="filter-agent"
            value={filters.agentId}
            onChange={(event) => changeFilters({ agentId: event.target.value })}
            className={inputClass}
          >
            <option value="">All agents</option>
            {(agents.data ?? []).map((agent) => (
              <option key={agent.id} value={agent.id}>
                {agent.fullName} · {agent.mobile}
              </option>
            ))}
          </select>
        </div>
        <div>
          <label htmlFor="filter-from" className={labelClass}>
            From date
          </label>
          <input
            id="filter-from"
            type="date"
            value={filters.from}
            max={filters.to || undefined}
            onChange={(event) => changeFilters({ from: event.target.value })}
            className={inputClass}
          />
        </div>
        <div>
          <label htmlFor="filter-to" className={labelClass}>
            To date
          </label>
          <input
            id="filter-to"
            type="date"
            value={filters.to}
            min={filters.from || undefined}
            onChange={(event) => changeFilters({ to: event.target.value })}
            className={inputClass}
          />
        </div>
        <div className="flex items-end">
          <button
            type="button"
            onClick={resetFilters}
            disabled={!filtered}
            className={`${secondaryButton} w-full`}
          >
            Reset filters
          </button>
        </div>
      </section>

      <section
        aria-label="Allocation history"
        aria-busy={allocations.isFetching}
        className="rounded-2xl border border-slate-200 bg-white shadow-sm"
      >
        {allocations.isPending ? (
          <p className="px-4 py-8 text-center text-sm text-slate-600">
            Loading allocations…
          </p>
        ) : allocations.isError ? (
          <div role="alert" className="space-y-3 px-4 py-8 text-center">
            <p className="text-sm text-rose-800">
              {problemMessage(allocations.error)}
            </p>
            <button
              type="button"
              onClick={() => void allocations.refetch()}
              className={secondaryButton}
            >
              Try again
            </button>
          </div>
        ) : page && page.items.length === 0 ? (
          <div className="px-4 py-10 text-center">
            <p className="font-semibold text-slate-900">No allocations</p>
            <p className="mt-1 text-sm text-slate-600">
              {filtered
                ? 'Nothing matches these filters. Try another search, agent or date range.'
                : 'Allocate funds to an agent to see it here.'}
            </p>
          </div>
        ) : page ? (
          <>
            {/* Phones (360 px and up): one card per allocation. */}
            <ul className="divide-y divide-slate-200 md:hidden">
              {page.items.map((item) => (
                <li key={item.reference} className="space-y-1 px-4 py-3">
                  <div className="flex items-start justify-between gap-3">
                    <p className="font-mono text-xs text-slate-900">
                      {item.reference}
                    </p>
                    <StatusPill status={item.status} />
                  </div>
                  <p className="text-lg font-bold tabular-nums text-slate-900">
                    {formatBdt(item.amount)}
                  </p>
                  <p className="text-sm text-slate-900">
                    {item.agent.fullName}{' '}
                    <span className="text-slate-600">
                      · {item.agent.mobile}
                    </span>
                  </p>
                  {item.note && (
                    <p className="text-sm text-slate-700">{item.note}</p>
                  )}
                  <p className="text-xs text-slate-600">
                    {dhakaDateTime.format(new Date(item.createdAt))} · by{' '}
                    {item.allocatedBy.fullName}
                  </p>
                </li>
              ))}
            </ul>

            {/* Tablets and desktops: a table. */}
            <div className="hidden overflow-x-auto md:block">
              <table className="min-w-full text-left text-sm">
                <caption className="sr-only">
                  Allocations, page {page.page} of{' '}
                  {Math.max(page.totalPages, 1)}
                </caption>
                <thead className="bg-slate-50 text-xs uppercase text-slate-700">
                  <tr>
                    {COLUMNS.map((column) => (
                      <th
                        key={column}
                        scope="col"
                        className={`whitespace-nowrap px-4 py-3 ${column === 'Amount (৳)' ? 'text-right' : ''}`}
                      >
                        {column}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200">
                  {page.items.map((item) => (
                    <tr key={item.reference}>
                      <td className="whitespace-nowrap px-4 py-3 font-mono text-xs text-slate-900">
                        {item.reference}
                      </td>
                      <td className="whitespace-nowrap px-4 py-3 text-slate-900">
                        {dhakaDateTime.format(new Date(item.createdAt))}
                      </td>
                      <td className="px-4 py-3">
                        <p className="font-semibold text-slate-900">
                          {item.agent.fullName}
                        </p>
                        <p className="text-xs text-slate-600">
                          {item.agent.mobile}
                        </p>
                      </td>
                      <td className="max-w-[16rem] px-4 py-3 text-slate-700">
                        {item.note ?? '—'}
                      </td>
                      <td className="whitespace-nowrap px-4 py-3 text-right font-semibold tabular-nums text-slate-900">
                        {formatBdt(item.amount)}
                      </td>
                      <td className="px-4 py-3 text-slate-900">
                        {item.allocatedBy.fullName}
                      </td>
                      <td className="px-4 py-3">
                        <StatusPill status={item.status} />
                        {item.failureCode && (
                          <p className="mt-1 text-xs text-rose-800">
                            {item.failureCode}
                          </p>
                        )}
                      </td>
                    </tr>
                  ))}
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
              {page.total} {page.total === 1 ? 'allocation' : 'allocations'}
            </p>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() =>
                  setFilters((current) => ({
                    ...current,
                    page: current.page - 1,
                  }))
                }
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
                onClick={() =>
                  setFilters((current) => ({
                    ...current,
                    page: current.page + 1,
                  }))
                }
                disabled={filters.page >= page.totalPages}
                className={`${secondaryButton} px-3 py-1.5`}
              >
                Next
              </button>
            </div>
          </nav>
        )}
      </section>

      {dialogOpen && (
        <AllocateFundsModal
          onClose={() => setDialogOpen(false)}
          onDone={(result) => {
            setDialogOpen(false);
            setNotice(
              `Allocated ${formatBdt(result.amount)} to ${result.to.name}. Reference ${result.reference}. New float ${formatBdt(result.balanceAfter)}.`,
            );
          }}
        />
      )}
    </main>
  );
}

function StatusPill({ status }: { status: AllocationItem['status'] }) {
  return (
    <span
      className={`inline-block whitespace-nowrap rounded-full px-2.5 py-0.5 text-xs font-semibold ${STATUS_PILL[status]}`}
    >
      {status === 'COMPLETED' ? 'Completed' : 'Failed'}
    </span>
  );
}
