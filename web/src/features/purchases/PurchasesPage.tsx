import { useState } from 'react';
import { formatPaiseAsRupees } from '../cards/money';
import { PurchaseForm } from './PurchaseForm';
import { useCreatePurchaseMutation, useDeletePurchaseMutation, useListPurchasesQuery, useUpdatePurchaseMutation } from './purchasesApi';
import type { Purchase, UpsertPurchaseInput } from './types';

type Panel = { mode: 'closed' } | { mode: 'create' } | { mode: 'edit'; purchase: Purchase };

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

export function PurchasesPage() {
  const { data: purchases, isLoading, isFetching, isError, error, refetch } = useListPurchasesQuery();
  const [createPurchase, { isLoading: creating }] = useCreatePurchaseMutation();
  const [updatePurchase, { isLoading: updating }] = useUpdatePurchaseMutation();
  const [deletePurchase] = useDeletePurchaseMutation();

  const [panel, setPanel] = useState<Panel>({ mode: 'closed' });
  const [formError, setFormError] = useState<string | null>(null);
  const [deleteError, setDeleteError] = useState<string | null>(null);
  const [deletingId, setDeletingId] = useState<string | null>(null);

  async function handleCreate(input: UpsertPurchaseInput) {
    setFormError(null);
    try {
      await createPurchase(input).unwrap();
      setPanel({ mode: 'closed' });
    } catch (err) {
      setFormError(errorMessage(err));
    }
  }

  async function handleUpdate(id: string, input: UpsertPurchaseInput) {
    setFormError(null);
    try {
      await updatePurchase({ id, body: input }).unwrap();
      setPanel({ mode: 'closed' });
    } catch (err) {
      setFormError(errorMessage(err));
    }
  }

  async function handleDelete(id: string) {
    setDeleteError(null);
    setDeletingId(id);
    try {
      await deletePurchase(id).unwrap();
    } catch (err) {
      setDeleteError(errorMessage(err));
    } finally {
      setDeletingId(null);
    }
  }

  return (
    <section className="purchases-page">
      <header className="cards-page-header">
        <h2>Purchases</h2>
        {panel.mode === 'closed' && (
          <button
            type="button"
            onClick={() => {
              setFormError(null);
              setPanel({ mode: 'create' });
            }}
          >
            + Add purchase
          </button>
        )}
      </header>

      {panel.mode === 'create' && (
        <PurchaseForm onSubmit={handleCreate} onCancel={() => setPanel({ mode: 'closed' })} submitting={creating} serverError={formError} />
      )}
      {panel.mode === 'edit' && (
        <PurchaseForm
          initial={panel.purchase}
          onSubmit={(input) => handleUpdate(panel.purchase.id, input)}
          onCancel={() => setPanel({ mode: 'closed' })}
          submitting={updating}
          serverError={formError}
        />
      )}

      {deleteError && (
        <p className="form-error" role="alert">
          {deleteError}
        </p>
      )}

      {isLoading && <p className="status-message">Loading purchases…</p>}

      {isError && !isLoading && (
        <div className="status-message status-error" role="alert">
          <p>Couldn't load your purchases: {errorMessage(error)}</p>
          <button type="button" onClick={() => refetch()}>
            Retry
          </button>
        </div>
      )}

      {!isLoading && !isError && purchases && purchases.length === 0 && (
        <p className="status-message">No purchases yet. Add your first purchase to get started.</p>
      )}

      {!isLoading && !isError && purchases && purchases.length > 0 && (
        <ul className="purchase-list" aria-busy={isFetching}>
          {purchases.map((purchase) => (
            <li key={purchase.id} className="purchase-row">
              <div className="purchase-row-main">
                <strong>{purchase.merchantName ?? purchase.categoryName}</strong>
                <span className="card-row-bank">
                  {purchase.categoryName} · {purchase.channel} · {purchase.date}
                </span>
                {purchase.note && <span className="card-row-bank">{purchase.note}</span>}
              </div>
              <div className="purchase-legs">
                <span className="purchase-total">{formatPaiseAsRupees(purchase.totalAmountPaise)}</span>
                {purchase.legs.map((leg) => (
                  <span key={leg.id} className="purchase-leg">
                    {leg.cardName}: {formatPaiseAsRupees(leg.amountPaise)}
                    {leg.pointsEarned !== null && ` (+${leg.pointsEarned} pts)`}
                  </span>
                ))}
                {purchase.offer && (
                  <span className="purchase-leg">
                    Offer: {purchase.offer.title} (-{formatPaiseAsRupees(purchase.offer.discountPaise)})
                  </span>
                )}
              </div>
              <div className="card-row-actions">
                <button
                  type="button"
                  onClick={() => {
                    setFormError(null);
                    setPanel({ mode: 'edit', purchase });
                  }}
                >
                  Edit
                </button>
                <button type="button" onClick={() => handleDelete(purchase.id)} disabled={deletingId === purchase.id}>
                  {deletingId === purchase.id ? 'Deleting…' : 'Delete'}
                </button>
              </div>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
