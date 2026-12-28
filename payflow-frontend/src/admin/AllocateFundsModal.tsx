import { zodResolver } from '@hookform/resolvers/zod';
import { useRef, useState } from 'react';
import { useForm, useWatch } from 'react-hook-form';
import Modal from '../components/Modal';
import { newIdempotencyKey } from '../lib/idempotency';
import { formatBdt } from '../lib/money';
import { problemMessage, readProblem } from '../lib/problem';
import { allocationSchema, type AllocationFormValues } from '../schemas/admin';
import {
  useAgents,
  useAllocate,
  type AllocationResult,
} from './allocationsApi';
import {
  errorTextClass,
  inputClass,
  labelClass,
  primaryButton,
  secondaryButton,
} from './formStyles';

interface AllocateFundsModalProps {
  onClose: () => void;
  onDone: (result: AllocationResult) => void;
}

// The answer to these is final, so a retry would only repeat it.
const FIELD_ERRORS: Record<string, keyof AllocationFormValues> = {
  AMOUNT_INVALID: 'amount',
  NOT_AN_AGENT: 'agentId',
  RECIPIENT_INACTIVE: 'agentId',
  NOT_FOUND: 'agentId',
};

// WAL-17: the admin finds an agent by name or number.
function matches(
  agent: { fullName: string; mobile: string },
  search: string,
): boolean {
  const term = search.trim().toLowerCase();
  return (
    term === '' ||
    agent.fullName.toLowerCase().includes(term) ||
    agent.mobile.includes(term)
  );
}

// FR-ADM-05: move simulated BDT from the treasury to an ACTIVE agent. Step 1
// is the form, step 2 shows what will happen and asks the admin to confirm;
// nothing is sent before that second click.
export default function AllocateFundsModal({
  onClose,
  onDone,
}: AllocateFundsModalProps) {
  const agents = useAgents('ACTIVE');
  const allocate = useAllocate();
  // FR-TXN-09: one key per distinct submission. Sending the very same values
  // again (after a timeout, say) reuses the key, so the server runs it once.
  const attempt = useRef<{ values: string; key: string } | null>(null);
  const [search, setSearch] = useState('');
  // Set while the confirmation step is on screen.
  const [review, setReview] = useState<AllocationFormValues | null>(null);
  const {
    register,
    handleSubmit,
    setError,
    control,
    formState: { errors },
  } = useForm<AllocationFormValues>({
    resolver: zodResolver(allocationSchema),
    defaultValues: { agentId: '', amount: '', note: '' },
  });
  const selectedId = useWatch({ control, name: 'agentId' });

  const submit = (values: AllocationFormValues) => {
    const signature = JSON.stringify(values);
    if (attempt.current?.values !== signature) {
      attempt.current = { values: signature, key: newIdempotencyKey() };
    }
    allocate.mutate(
      { values, idempotencyKey: attempt.current.key },
      {
        onSuccess: (result) => {
          attempt.current = null;
          onDone(result);
        },
        onError: (error) => {
          const problem = readProblem(error);
          // A rule refused it and the server stored that answer under this
          // key, so trying again (say, after reactivating the agent) must
          // use a new one, or it would only get the same refusal back.
          if (
            problem?.status === 422 ||
            problem?.status === 403 ||
            problem?.status === 404
          ) {
            attempt.current = null;
          }
          const code = problem?.code;
          const field = code ? FIELD_ERRORS[code] : undefined;
          if (field) {
            // The mistake is in the form, so go back to it.
            setReview(null);
            setError(field, { message: problemMessage(error) });
          }
        },
      },
    );
  };

  const errorCode = readProblem(allocate.error)?.code;
  const showFormError =
    allocate.isError && !(errorCode && FIELD_ERRORS[errorCode]);
  const activeAgents = agents.data ?? [];
  // The chosen agent stays in the list even when the search no longer fits.
  const shownAgents = activeAgents.filter(
    (agent) => agent.id === selectedId || matches(agent, search),
  );
  const reviewedAgent = review
    ? activeAgents.find((agent) => agent.id === review.agentId)
    : undefined;

  if (review) {
    return (
      <Modal
        title="Allocate funds"
        description="Check the details. This cannot be undone."
        onClose={onClose}
        busy={allocate.isPending}
      >
        <div className="space-y-4">
          {showFormError && (
            <p
              role="alert"
              className="rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-sm text-rose-800"
            >
              {problemMessage(allocate.error)}
            </p>
          )}

          <p className="text-sm font-semibold text-slate-900">
            Confirm this allocation
          </p>
          <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-2 text-sm">
            <dt className="text-slate-600">Agent</dt>
            <dd className="font-semibold text-slate-900">
              {reviewedAgent
                ? `${reviewedAgent.fullName} · ${reviewedAgent.mobile}`
                : `Agent ${review.agentId}`}
            </dd>
            {reviewedAgent && (
              <>
                <dt className="text-slate-600">Float now</dt>
                <dd className="tabular-nums text-slate-900">
                  {formatBdt(reviewedAgent.balance ?? '0.00')}
                </dd>
              </>
            )}
            <dt className="text-slate-600">Amount</dt>
            <dd className="tabular-nums font-semibold text-slate-900">
              {formatBdt(review.amount)}
            </dd>
            <dt className="text-slate-600">Reason</dt>
            <dd className="text-slate-900">{review.note}</dd>
          </dl>

          <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
            <button
              type="button"
              onClick={() => {
                allocate.reset();
                setReview(null);
              }}
              disabled={allocate.isPending}
              className={secondaryButton}
            >
              Back
            </button>
            <button
              type="button"
              onClick={() => submit(review)}
              disabled={allocate.isPending}
              className={primaryButton}
            >
              {allocate.isPending ? 'Allocating…' : 'Confirm allocation'}
            </button>
          </div>
        </div>
      </Modal>
    );
  }

  return (
    <Modal
      title="Allocate funds"
      description="Moves simulated BDT from the treasury to an agent's float. This cannot be undone."
      onClose={onClose}
      busy={allocate.isPending}
    >
      <form
        noValidate
        onSubmit={(event) => {
          allocate.reset();
          void handleSubmit((values) => setReview(values))(event);
        }}
        className="space-y-4"
      >
        {showFormError && (
          <p
            role="alert"
            className="rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-sm text-rose-800"
          >
            {problemMessage(allocate.error)}
          </p>
        )}

        <div>
          <label htmlFor="allocation-search" className={labelClass}>
            Search agent by name or number
          </label>
          <input
            id="allocation-search"
            type="search"
            autoComplete="off"
            placeholder="e.g. Mirpur or 01811"
            value={search}
            onChange={(event) => setSearch(event.target.value)}
            className={inputClass}
          />
          {search.trim() !== '' && !agents.isPending && (
            <p role="status" className="mt-1 text-xs text-slate-600">
              {shownAgents.length === 0
                ? 'No active agent matches your search.'
                : `${shownAgents.length} of ${activeAgents.length} agents shown.`}
            </p>
          )}
        </div>

        <div>
          <label htmlFor="allocation-agent" className={labelClass}>
            Agent
          </label>
          <select
            id="allocation-agent"
            disabled={agents.isPending}
            aria-invalid={errors.agentId ? 'true' : 'false'}
            aria-describedby={
              errors.agentId ? 'allocation-agent-error' : undefined
            }
            className={inputClass}
            {...register('agentId')}
          >
            <option value="">
              {agents.isPending
                ? 'Loading agents…'
                : activeAgents.length === 0
                  ? 'No active agents'
                  : 'Choose an agent'}
            </option>
            {shownAgents.map((agent) => (
              <option key={agent.id} value={agent.id}>
                {agent.fullName} · {agent.mobile} · float{' '}
                {formatBdt(agent.balance ?? '0.00')}
              </option>
            ))}
          </select>
          {agents.isError && (
            <p role="alert" className={errorTextClass}>
              Could not load agents: {problemMessage(agents.error)}
            </p>
          )}
          {errors.agentId && (
            <p
              id="allocation-agent-error"
              role="alert"
              className={errorTextClass}
            >
              {errors.agentId.message}
            </p>
          )}
        </div>

        <div>
          <label htmlFor="allocation-amount" className={labelClass}>
            Amount (৳)
          </label>
          <input
            id="allocation-amount"
            type="text"
            inputMode="decimal"
            autoComplete="off"
            placeholder="100000.00"
            aria-invalid={errors.amount ? 'true' : 'false'}
            aria-describedby={
              errors.amount
                ? 'allocation-amount-error'
                : 'allocation-amount-hint'
            }
            className={`${inputClass} tabular-nums`}
            {...register('amount')}
          />
          <p
            id="allocation-amount-hint"
            className="mt-1 text-xs text-slate-600"
          >
            BDT with at most 2 decimals. Allocations have no upper limit.
          </p>
          {errors.amount && (
            <p
              id="allocation-amount-error"
              role="alert"
              className={errorTextClass}
            >
              {errors.amount.message}
            </p>
          )}
        </div>

        <div>
          <label htmlFor="allocation-note" className={labelClass}>
            Reason (required)
          </label>
          <input
            id="allocation-note"
            type="text"
            maxLength={140}
            placeholder="e.g. Opening float"
            aria-invalid={errors.note ? 'true' : 'false'}
            aria-describedby={errors.note ? 'allocation-note-error' : undefined}
            className={inputClass}
            {...register('note')}
          />
          {errors.note && (
            <p
              id="allocation-note-error"
              role="alert"
              className={errorTextClass}
            >
              {errors.note.message}
            </p>
          )}
        </div>

        <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
          <button
            type="button"
            onClick={onClose}
            disabled={allocate.isPending}
            className={secondaryButton}
          >
            Cancel
          </button>
          <button type="submit" className={primaryButton}>
            Review allocation
          </button>
        </div>
      </form>
    </Modal>
  );
}
