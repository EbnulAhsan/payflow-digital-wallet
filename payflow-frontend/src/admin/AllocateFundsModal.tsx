import { zodResolver } from '@hookform/resolvers/zod';
import { useRef } from 'react';
import { useForm } from 'react-hook-form';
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

// FR-ADM-05: move simulated BDT from the treasury to an ACTIVE agent.
export default function AllocateFundsModal({
  onClose,
  onDone,
}: AllocateFundsModalProps) {
  const agents = useAgents('ACTIVE');
  const allocate = useAllocate();
  // FR-TXN-09: one key per distinct submission. Sending the very same values
  // again (after a timeout, say) reuses the key, so the server runs it once.
  const attempt = useRef<{ values: string; key: string } | null>(null);
  const {
    register,
    handleSubmit,
    setError,
    formState: { errors },
  } = useForm<AllocationFormValues>({
    resolver: zodResolver(allocationSchema),
    defaultValues: { agentId: '', amount: '', note: '' },
  });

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
          const code = readProblem(error)?.code;
          const field = code ? FIELD_ERRORS[code] : undefined;
          if (field) {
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
          void handleSubmit(submit)(event);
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
            {activeAgents.map((agent) => (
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
          <button
            type="submit"
            disabled={allocate.isPending}
            className={primaryButton}
          >
            {allocate.isPending ? 'Allocating…' : 'Allocate funds'}
          </button>
        </div>
      </form>
    </Modal>
  );
}
