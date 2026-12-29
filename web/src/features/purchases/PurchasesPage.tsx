import { useState } from 'react';
import { PencilIcon, PlusIcon, TrashIcon } from '../../components/icons';
import { Badge, Button, Card, EmptyState, ErrorState, InlineError, ListSkeleton } from '../../components/ui';
import { useListCardsQuery } from '../cards/cardsApi';
import { formatPaiseAsRupees } from '../cards/money';
import { PurchaseForm } from './PurchaseForm';
import { useCreatePurchaseMutation, useDeletePurchaseMutation, useListPurchasesQuery, useUpdatePurchaseMutation } from './purchasesApi';
import type { Purchase, UpsertPurchaseInput } from './types';

interface PurchasesPageProps {
  /** Lets this screen send a cardless user to the Cards tab instead of showing a form they can't use. */
  onGoToCards: () => void;
}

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

export function PurchasesPage({ onGoToCards }: PurchasesPageProps) {
  const { data: cards, isLoading: cardsLoading } = useListCardsQuery({ includeArchived: false });
  const hasCards = (cards?.length ?? 0) > 0;
  const { data: purchases, isLoading, isFetching, isError, error, refetch } = useListPurchasesQuery();
  const [createPurchase, { isLoading: creating }] = useCreatePurchaseMutation();
  const [updatePurchase, { isLoading: updating }] = useUpdatePurchaseMutation();
  const [deletePurchase] = useDeletePurchaseMutation();

  // The add-purchase form is the main thing on this screen -- it's always
  // visible, never hidden behind a click, since recording a purchase is
  // what this app is used for most often. Editing an existing purchase
  // takes over the same form in place instead of opening a second one.
  const [editingPurchase, setEditingPurchase] = useState<Purchase | null>(null);
  const [formKey, setFormKey] = useState(0);
  const [formError, setFormError] = useState<string | null>(null);
  const [deleteError, setDeleteError] = useState<string | null>(null);
  const [deletingId, setDeletingId] = useState<string | null>(null);

  async function handleCreate(input: UpsertPurchaseInput) {
    setFormError(null);
    try {
      await createPurchase(input).unwrap();
      setFormKey((k) => k + 1); // reset the form to a fresh blank state
    } catch (err) {
      setFormError(errorMessage(err));
    }
  }

  async function handleUpdate(id: string, input: UpsertPurchaseInput) {
    setFormError(null);
    try {
      await updatePurchase({ id, body: input }).unwrap();
      setEditingPurchase(null);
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
    <section className="flex flex-col gap-6">
      {!cardsLoading && !hasCards && (
        <Card className="flex flex-col items-start gap-3 border-emerald-100 p-5 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <h1 className="text-lg font-semibold text-slate-900">Add a card to get started</h1>
            <p className="text-sm text-slate-500">You'll need at least one card before you can log a purchase or get a recommendation.</p>
          </div>
          <Button variant="primary" onClick={onGoToCards}>
            <PlusIcon className="h-4 w-4" />
            Add your first card
          </Button>
        </Card>
      )}

      {(cardsLoading || hasCards) && (
        <div className="flex flex-col gap-5">
          <div className="flex items-center justify-between gap-2">
            <div>
              <h1 className="text-lg font-semibold text-slate-900 sm:text-xl">
                {editingPurchase ? 'Edit purchase' : 'Which card should you use?'}
              </h1>
              {!editingPurchase && (
                <p className="text-sm text-slate-500">Check before you buy, then save it here once you've paid.</p>
              )}
            </div>
            {editingPurchase && (
              <Button
                size="sm"
                onClick={() => {
                  setFormError(null);
                  setEditingPurchase(null);
                }}
              >
                Cancel edit
              </Button>
            )}
          </div>

          {editingPurchase ? (
            <PurchaseForm
              key={editingPurchase.id}
              initial={editingPurchase}
              onSubmit={(input) => handleUpdate(editingPurchase.id, input)}
              onCancel={() => setEditingPurchase(null)}
              submitting={updating}
              serverError={formError}
            />
          ) : (
            <PurchaseForm key={formKey} onSubmit={handleCreate} onCancel={() => setFormKey((k) => k + 1)} submitting={creating} serverError={formError} />
          )}
        </div>
      )}

      {deleteError && <InlineError message={deleteError} />}

      <div className="flex flex-col gap-3">
        <h2 className="text-sm font-semibold uppercase tracking-wide text-slate-500">Recent purchases</h2>

        {isLoading && <ListSkeleton />}

        {isError && !isLoading && <ErrorState message={`Couldn't load your purchases: ${errorMessage(error)}`} onRetry={refetch} />}

        {!isLoading && !isError && purchases && purchases.length === 0 && (
          <EmptyState title="No purchases yet" description="Use the form above to log your first purchase." />
        )}

        {!isLoading && !isError && purchases && purchases.length > 0 && (
          <ul className="grid grid-cols-1 gap-3 lg:grid-cols-2" aria-busy={isFetching}>
            {purchases.map((purchase) => {
              const label = purchase.merchantName ?? purchase.categoryName;
              return (
                <Card key={purchase.id} className="flex items-start gap-3 p-4 transition-colors hover:bg-slate-50 sm:p-5">
                  <CategoryGlyph label={label} />

                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-0.5">
                        <strong className="text-sm font-semibold text-slate-900">{label}</strong>
                        <span className="text-base font-semibold text-slate-900">{formatPaiseAsRupees(purchase.totalAmountPaise)}</span>
                      </div>
                      <p className="text-xs text-slate-500">
                        {purchase.categoryName} · {purchase.channel.charAt(0) + purchase.channel.slice(1).toLowerCase()} · {purchase.date}
                      </p>
                      {purchase.note && <p className="mt-0.5 text-xs italic text-slate-400">{purchase.note}</p>}

                      <div className="mt-2 flex flex-wrap items-center gap-1.5">
                        {purchase.legs.map((leg) => (
                          <Badge key={leg.id} tone="neutral">
                            {leg.cardName} · {formatPaiseAsRupees(leg.amountPaise)}
                            {leg.pointsEarned !== null && ` · +${leg.pointsEarned} pts`}
                          </Badge>
                        ))}
                        {purchase.offer && (
                          <Badge tone="success">
                            {purchase.offer.title} (-{formatPaiseAsRupees(purchase.offer.discountPaise)})
                          </Badge>
                        )}
                      </div>
                    </div>

                    <div className="flex shrink-0 gap-1">
                      <button
                        type="button"
                        aria-label="Edit purchase"
                        onClick={() => {
                          setFormError(null);
                          setEditingPurchase(purchase);
                        }}
                        className="flex h-8 w-8 items-center justify-center rounded-full text-slate-500 hover:bg-slate-200 hover:text-slate-700"
                      >
                        <PencilIcon className="h-4 w-4" />
                      </button>
                      <button
                        type="button"
                        aria-label="Delete purchase"
                        onClick={() => handleDelete(purchase.id)}
                        disabled={deletingId === purchase.id}
                        className="flex h-8 w-8 items-center justify-center rounded-full text-red-500 hover:bg-red-50 disabled:opacity-50"
                      >
                        <TrashIcon className="h-4 w-4" />
                      </button>
                    </div>
                </Card>
              );
            })}
          </ul>
        )}
      </div>
    </section>
  );
}

const glyphTones = [
  'bg-emerald-100 text-emerald-700',
  'bg-sky-100 text-sky-700',
  'bg-amber-100 text-amber-800',
  'bg-violet-100 text-violet-700',
  'bg-rose-100 text-rose-700',
  'bg-teal-100 text-teal-700',
];

function hashString(s: string): number {
  let h = 0;
  for (let i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) | 0;
  return Math.abs(h);
}

/** A colored initial glyph for a purchase row, deterministic per merchant/category name. */
function CategoryGlyph({ label }: { label: string }) {
  const tone = glyphTones[hashString(label) % glyphTones.length];
  return (
    <span className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-full text-sm font-semibold ${tone}`}>
      {label.charAt(0).toUpperCase()}
    </span>
  );
}
