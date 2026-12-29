import { useMemo, useState } from 'react';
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

  async function handleUpdate(id: string, input: { amountPaise: number; date: string }) {
    setFormError(null);
    try {
      await updatePayment({ id, body: input }).unwrap();
      setEditingId(null);
    } catch (err) {
      setFormError(errorMessage(err));
    }
  }

  async function handleDelete(id: string) {
    setDeleteError(null);
    setDeletingId(id);
    try {
      await deletePayment(id).unwrap();
    } catch (err) {
      setDeleteError(errorMessage(err));
    } finally {
      setDeletingId(null);
    }
  }

  const editingPayment: CardPayment | undefined = payments?.find((p) => p.id === editingId);

  return (
    <section className="purchases-page">
      <header className="cards-page-header">
        <h2>Card payments</h2>
      </header>

      {editingId && editingPayment ? (
        <CardPaymentForm
          cards={cards ?? []}
          initial={editingPayment}
          onSubmit={(input) => handleUpdate(editingId, input as { amountPaise: number; date: string })}
          onCancel={() => { setFormError(null); setEditingId(null); }}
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

      {deleteError && <p className="form-error" role="alert">{deleteError}</p>}

      {isLoading && <p className="status-message">Loading payments…</p>}

      {isError && !isLoading && (
        <div className="status-message status-error" role="alert">
          <p>Couldn't load payments: {errorMessage(error)}</p>
          <button type="button" onClick={() => refetch()}>
            Retry
          </button>
        </div>
      )}

      {!isLoading && !isError && payments && payments.length === 0 && <p className="status-message">No payments recorded yet.</p>}

      {!isLoading && !isError && payments && payments.length > 0 && (
        <ul className="purchase-list">
          {payments.map((payment) => (
            <li key={payment.id} className="purchase-row">
              <div className="purchase-row-main">
                <strong>{cardNameById.get(payment.cardId) ?? 'Unknown card'}</strong>
                <span className="card-row-bank">{payment.date}</span>
              </div>
              <div className="purchase-legs">
                <span className="purchase-total">{formatPaiseAsRupees(payment.amountPaise)}</span>
              </div>
              <div className="card-row-actions">
                <button type="button" onClick={() => { setFormError(null); setEditingId(payment.id); }}>
                  Edit
                </button>
                <button type="button" onClick={() => handleDelete(payment.id)} disabled={deletingId === payment.id}>
                  {deletingId === payment.id ? 'Deleting…' : 'Delete'}
                </button>
              </div>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
