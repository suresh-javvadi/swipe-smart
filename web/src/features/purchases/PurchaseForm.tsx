import { useMemo, useState } from 'react';
import { useListCardsQuery } from '../cards/cardsApi';
import { formatPaiseAsRupees, paiseToRupeesString, rupeesStringToPaise } from '../cards/money';
import { useListCategoriesQuery, useListMerchantsQuery, useRecommendPurchaseMutation } from './purchasesApi';
import type { Channel, Purchase, RankedRecommendation, UpsertPurchaseInput } from './types';

interface PurchaseFormProps {
  /** Present when editing an existing purchase; absent when creating a new one. */
  initial?: Purchase;
  onSubmit: (input: UpsertPurchaseInput) => Promise<void>;
  onCancel: () => void;
  submitting: boolean;
  serverError?: string | null;
}

interface FieldErrors {
  category?: string;
  date?: string;
  totalAmount?: string;
  cards?: string;
  split?: string;
}

function todayIso(): string {
  return new Date().toISOString().slice(0, 10);
}

export function PurchaseForm({ initial, onSubmit, onCancel, submitting, serverError }: PurchaseFormProps) {
  const { data: cards, isLoading: cardsLoading } = useListCardsQuery({ includeArchived: false });
  const { data: categories, isLoading: categoriesLoading } = useListCategoriesQuery();
  const { data: merchants, isLoading: merchantsLoading } = useListMerchantsQuery();
  const [recommend, { data: recommendation, isLoading: recommending, error: recommendError }] = useRecommendPurchaseMutation();

  const [merchantId, setMerchantId] = useState(initial?.merchantId ?? '');
  const [categoryId, setCategoryId] = useState(initial?.categoryId ?? '');
  const [channel, setChannel] = useState<Channel>(initial?.channel ?? 'ONLINE');
  const [date, setDate] = useState(initial?.date ?? todayIso());
  const [totalAmount, setTotalAmount] = useState(initial ? paiseToRupeesString(initial.totalAmountPaise) : '');
  const [note, setNote] = useState(initial?.note ?? '');
  const [selectedCardIds, setSelectedCardIds] = useState<string[]>(initial?.legs.map((l) => l.cardId) ?? []);
  const [legAmounts, setLegAmounts] = useState<Record<string, string>>(
    Object.fromEntries((initial?.legs ?? []).map((l) => [l.cardId, paiseToRupeesString(l.amountPaise)])),
  );
  // Errors are derived fresh from the current field values on every render
  // (see computeErrors below) -- `attempted` only controls whether they're
  // shown yet, so a corrected field's message disappears the moment it's
  // fixed instead of lingering until the next full submit.
  const [attempted, setAttempted] = useState(false);

  const totalAmountPaise = rupeesStringToPaise(totalAmount);
  const legSumPaise = selectedCardIds.reduce((sum, id) => sum + (rupeesStringToPaise(legAmounts[id] ?? '') ?? 0), 0);

  function computeErrors(): FieldErrors {
    const next: FieldErrors = {};
    if (!categoryId) next.category = 'Pick a category.';
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) next.date = 'Pick a date.';
    if (totalAmountPaise === null || totalAmountPaise <= 0) next.totalAmount = 'Enter an amount greater than 0.';
    if (selectedCardIds.length === 0) next.cards = 'Select at least one card.';
    if (totalAmountPaise !== null && selectedCardIds.length > 0 && legSumPaise !== totalAmountPaise) {
      next.split = `Split amounts (${formatPaiseAsRupees(legSumPaise)}) must add up to the total (${formatPaiseAsRupees(totalAmountPaise)}).`;
    }
    return next;
  }

  const errors = attempted ? computeErrors() : {};

  function toggleCard(cardId: string) {
    setSelectedCardIds((prev) => {
      if (prev.includes(cardId)) {
        const next = prev.filter((id) => id !== cardId);
        return next;
      }
      const next = [...prev, cardId];
      // Convenience: a single selected card always gets the full amount.
      if (next.length === 1 && totalAmountPaise !== null) {
        setLegAmounts((la) => ({ ...la, [cardId]: paiseToRupeesString(totalAmountPaise) }));
      }
      return next;
    });
  }

  function setLegAmount(cardId: string, value: string) {
    setLegAmounts((prev) => ({ ...prev, [cardId]: value }));
  }

  function applySplitSuggestion(allocations: { cardId: string; amountPaise: number }[]) {
    setSelectedCardIds(allocations.map((a) => a.cardId));
    setLegAmounts(Object.fromEntries(allocations.map((a) => [a.cardId, paiseToRupeesString(a.amountPaise)])));
  }

  function useSingleCard(cardId: string) {
    if (totalAmountPaise === null) return;
    setSelectedCardIds([cardId]);
    setLegAmounts({ [cardId]: paiseToRupeesString(totalAmountPaise) });
  }

  async function handleGetRecommendations() {
    setAttempted(true);
    if (!categoryId || totalAmountPaise === null || totalAmountPaise <= 0 || !/^\d{4}-\d{2}-\d{2}$/.test(date)) return;
    await recommend({ merchantId: merchantId || undefined, categoryId, channel, date, amountPaise: totalAmountPaise });
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setAttempted(true);
    const currentErrors = computeErrors();
    if (Object.keys(currentErrors).length > 0) return;

    await onSubmit({
      merchantId: merchantId || undefined,
      categoryId,
      channel,
      date,
      totalAmountPaise: totalAmountPaise!,
      note: note.trim() || undefined,
      legs: selectedCardIds.map((cardId) => ({ cardId, amountPaise: rupeesStringToPaise(legAmounts[cardId] ?? '') ?? 0 })),
    });
  }

  const activeCards = useMemo(() => (cards ?? []).filter((c) => !c.archivedAt), [cards]);

  return (
    <form className="purchase-form" onSubmit={handleSubmit} noValidate>
      <div className="field-row">
        <div className="field">
          <label htmlFor="merchant">Merchant (optional)</label>
          <select
            id="merchant"
            value={merchantId}
            onChange={(e) => {
              setMerchantId(e.target.value);
              const merchant = merchants?.find((m) => m.id === e.target.value);
              if (merchant) setCategoryId(merchant.defaultCategoryId);
            }}
            disabled={merchantsLoading}
          >
            <option value="">None</option>
            {merchants?.map((m) => (
              <option key={m.id} value={m.id}>
                {m.name}
              </option>
            ))}
          </select>
        </div>
        <div className="field">
          <label htmlFor="category">Category</label>
          <select id="category" value={categoryId} onChange={(e) => setCategoryId(e.target.value)} disabled={categoriesLoading}>
            <option value="">Select a category…</option>
            {categories?.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </select>
          {errors.category && <p className="field-error">{errors.category}</p>}
        </div>
      </div>

      <div className="field-row">
        <div className="field">
          <label htmlFor="channel">Channel</label>
          <select id="channel" value={channel} onChange={(e) => setChannel(e.target.value as Channel)}>
            <option value="ONLINE">Online</option>
            <option value="OFFLINE">Offline</option>
          </select>
        </div>
        <div className="field">
          <label htmlFor="date">Date</label>
          <input id="date" type="date" value={date} onChange={(e) => setDate(e.target.value)} />
          {errors.date && <p className="field-error">{errors.date}</p>}
        </div>
        <div className="field">
          <label htmlFor="totalAmount">Amount (Rs)</label>
          <input id="totalAmount" inputMode="decimal" value={totalAmount} onChange={(e) => setTotalAmount(e.target.value)} />
          {errors.totalAmount && <p className="field-error">{errors.totalAmount}</p>}
        </div>
      </div>

      <div className="field">
        <label htmlFor="note">Note (optional)</label>
        <input id="note" value={note} onChange={(e) => setNote(e.target.value)} />
      </div>

      <div className="recommend-block">
        <button type="button" onClick={handleGetRecommendations} disabled={recommending}>
          {recommending ? 'Checking…' : 'Show best-card recommendations'}
        </button>

        {recommendError && (
          <p className="form-error" role="alert">
            Couldn't get recommendations: {errorMessage(recommendError)}
          </p>
        )}

        {recommendation && (
          <ul className="recommendation-list">
            {recommendation.recommendations.map((rec: RankedRecommendation) => (
              <li key={rec.cardId} className={`recommendation-row${rec.canAfford ? '' : ' recommendation-row-unaffordable'}`}>
                <div className="recommendation-main">
                  <strong>{rec.cardName}</strong>
                  <span className="card-row-bank">{rec.bank}</span>
                </div>
                <p className="recommendation-reason">{rec.reason}</p>
                <div className="recommendation-numbers">
                  {rec.pointsEarned > 0 && <span>{rec.pointsEarned} pts</span>}
                  {rec.discountPaise > 0 && <span>{formatPaiseAsRupees(rec.discountPaise)} off</span>}
                  <span>Est. value: {formatPaiseAsRupees(rec.estimatedValuePaise)}</span>
                </div>
                {rec.canAfford && (
                  <button type="button" onClick={() => useSingleCard(rec.cardId)}>
                    Use this card
                  </button>
                )}
              </li>
            ))}
            {recommendation.splitSuggestion && (
              <li className="recommendation-row">
                <p className="recommendation-reason">
                  No single card covers this. Suggested split:{' '}
                  {recommendation.splitSuggestion
                    .map((a) => `${activeCards.find((c) => c.id === a.cardId)?.name ?? a.cardId} (${formatPaiseAsRupees(a.amountPaise)})`)
                    .join(' + ')}
                </p>
                <button type="button" onClick={() => applySplitSuggestion(recommendation.splitSuggestion!)}>
                  Apply this split
                </button>
              </li>
            )}
          </ul>
        )}
      </div>

      <fieldset className="card-select-field">
        <legend>Pay with</legend>
        {cardsLoading && <p className="status-message">Loading cards…</p>}
        {!cardsLoading && activeCards.length === 0 && <p className="status-message">Add a card first.</p>}
        {activeCards.map((card) => (
          <div key={card.id} className="card-select-row">
            <label className="checkbox-label">
              <input type="checkbox" checked={selectedCardIds.includes(card.id)} onChange={() => toggleCard(card.id)} />
              {card.name} <span className="card-row-bank">({card.bank})</span>
            </label>
            {selectedCardIds.includes(card.id) && (
              <input
                className="split-amount-input"
                inputMode="decimal"
                aria-label={`Amount on ${card.name}`}
                value={legAmounts[card.id] ?? ''}
                onChange={(e) => setLegAmount(card.id, e.target.value)}
              />
            )}
          </div>
        ))}
        {errors.cards && <p className="field-error">{errors.cards}</p>}
        {errors.split && <p className="field-error">{errors.split}</p>}
      </fieldset>

      {serverError && (
        <p className="form-error" role="alert">
          {serverError}
        </p>
      )}

      <div className="form-actions">
        <button type="submit" disabled={submitting}>
          {submitting ? 'Saving…' : initial ? 'Save changes' : 'Add purchase'}
        </button>
        <button type="button" onClick={onCancel} disabled={submitting}>
          Cancel
        </button>
      </div>
    </form>
  );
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
