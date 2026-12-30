import { useMemo, useState } from 'react';
import { PencilIcon, TrashIcon } from '../../components/icons';
import { Button, Card, EmptyState, ErrorState, InlineError, ListSkeleton, Modal, PageHeader } from '../../components/ui';
import { errorCode } from '../../app/errors';
import { useListCardsQuery } from '../cards/cardsApi';
import { formatPaiseAsRupees } from '../cards/money';
import { CardPaymentForm } from './CardPaymentForm';
import { useCreateCardPaymentMutation, useDeleteCardPaymentMutation, useListCardPaymentsQuery, useUpdateCardPaymentMutation } from './cardPaymentsApi';
import type { CardPayment } from './types';

function errorMessage(err: unknown): string {
  if (err && typeof err === 'object' && 'data' in err) {
    const data = (err as { data?: unknown }).data;
    if (data && typeof data === 'object' && 'message' in data) {
      const message = (data as { message?: unknown }).message;
      if (typeof message === 'string') return message;
      if (Array.isArray(message)) return message.join(', ');
    }
  }
  return 'Something went wrong. Please try again.';
}

export function CardPaymentsPage() {
  const { data: cards } = useListCardsQuery({ includeArchived: false });
  const { data: payments, isLoading, isError, error, refetch } = useListCardPaymentsQuery();
  const [createPayment, { isLoading: creating }] = useCreateCardPaymentMutation();
  const [updatePayment, { isLoading: updating }] = useUpdateCardPaymentMutation();
  const [deletePayment] = useDeleteCardPaymentMutation();

  const [editingId, setEditingId] = useState<string | null>(null);
  const [formError, setFormError] = useState<string | null>(null);
  const [deleteError, setDeleteError] = useState<string | null>(null);
  /** A change refused because it overspends the limit, waiting for the user to confirm it. */
  const [overLimit, setOverLimit] = useState<{ message: string; action: string; confirm: () => Promise<void> } | null>(null);
  const [deletingId, setDeletingId] = useState<string | null>(null);

  const cardNameById = useMemo(() => new Map((cards ?? []).map((c) => [c.id, `${c.name} (${c.bank})`])), [cards]);

  async function handleCreate(input: { cardId: string; amountPaise: number; date: string }) {
    setFormError(null);
    try {
      await createPayment(input).unwrap();
    } catch (err) {
      setFormError(errorMessage(err));
    }
  }

  async function handleUpdate(id: string, input: { amountPaise: number; date: string }, confirmOverLimit?: boolean) {
    setFormError(null);
    try {
      await updatePayment({ id, body: { ...input, confirmOverLimit } }).unwrap();
      setEditingId(null);
    } catch (err) {
      if (errorCode(err) === 'OVER_LIMIT') {
        setOverLimit({ message: errorMessage(err), action: 'Save anyway', confirm: () => handleUpdate(id, input, true) });
        return;
      }
      setFormError(errorMessage(err));
    }
  }

  async function handleDelete(id: string, confirmOverLimit?: boolean) {
    setDeleteError(null);
    setDeletingId(id);
    try {
      await deletePayment({ id, confirmOverLimit }).unwrap();
    } catch (err) {
      if (errorCode(err) === 'OVER_LIMIT') {
        setOverLimit({ message: errorMessage(err), action: 'Delete anyway', confirm: () => handleDelete(id, true) });
        return;
      }
      setDeleteError(errorMessage(err));
    } finally {
      setDeletingId(null);
    }
  }

  const editingPayment: CardPayment | undefined = payments?.find((p) => p.id === editingId);

  return (
    <section className="flex flex-col gap-5">
      <PageHeader title="Card payments" />

      <Card className="p-4 sm:p-6">
        {editingId && editingPayment ? (
          <CardPaymentForm
            key={editingId} // a fresh form per payment, never another one's values
            cards={cards ?? []}
            initial={editingPayment}
            onSubmit={(input) => handleUpdate(editingId, input as { amountPaise: number; date: string })}
            onCancel={() => {
              setFormError(null);
              setEditingId(null);
            }}
            submitting={updating}
            serverError={formError}
          />
        ) : (
          <CardPaymentForm
            cards={cards ?? []}
            onSubmit={(input) => handleCreate(input as { cardId: string; amountPaise: number; date: string })}
            submitting={creating}
            serverError={formError}
          />
        )}
      </Card>

      <Modal open={overLimit !== null} onClose={() => setOverLimit(null)} title="Credit limit overspent">
        {overLimit && (
          <div className="flex flex-col gap-3">
            <p className="text-sm text-slate-700">{overLimit.message} Continue only if the payment record itself is wrong.</p>
            <div className="flex gap-2">
              <Button
                variant="danger"
                onClick={() => {
                  setOverLimit(null);
                  void overLimit.confirm();
                }}
              >
                {overLimit.action}
              </Button>
              <Button onClick={() => setOverLimit(null)}>Cancel</Button>
            </div>
          </div>
        )}
      </Modal>

      {deleteError && <InlineError message={deleteError} />}

      {isLoading && <ListSkeleton rows={2} />}

      {isError && !isLoading && <ErrorState message={`Couldn't load payments: ${errorMessage(error)}`} onRetry={refetch} />}

      {!isLoading && !isError && payments && payments.length === 0 && <EmptyState title="No payments recorded yet" />}

      {!isLoading && !isError && payments && payments.length > 0 && (
        <ul className="flex flex-col gap-3">
          {payments.map((payment) => (
            <li key={payment.id}>
              <Card className="flex flex-wrap items-center justify-between gap-3 p-4">
                <div>
                  <strong className="text-sm font-semibold text-slate-900">{cardNameById.get(payment.cardId) ?? 'Unknown card'}</strong>
                  <p className="text-xs text-slate-500">{payment.date}</p>
                </div>
                <span className="text-sm font-semibold text-slate-900">{formatPaiseAsRupees(payment.amountPaise)}</span>
                <div className="flex gap-2">
                  <Button
                    size="sm"
                    onClick={() => {
                      setFormError(null);
                      setEditingId(payment.id);
                    }}
                  >
                    <PencilIcon className="h-3.5 w-3.5" />
                    Edit
                  </Button>
                  <Button variant="danger" size="sm" onClick={() => handleDelete(payment.id)} disabled={deletingId === payment.id}>
                    <TrashIcon className="h-3.5 w-3.5" />
                    {deletingId === payment.id ? 'Deleting…' : 'Delete'}
                  </Button>
                </div>
              </Card>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
