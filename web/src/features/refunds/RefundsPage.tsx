import { useMemo, useState } from 'react';
import { formatPaiseAsRupees } from '../cards/money';
import { useListPurchasesQuery } from '../purchases/purchasesApi';
import { buildRefundableLegs, RefundForm } from './RefundForm';
import { useCreateRefundMutation, useListRefundsQuery } from './refundsApi';
import type { RefundResult } from './types';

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

export function RefundsPage() {
  const { data: purchases, isLoading: purchasesLoading, isError: purchasesError, error: purchasesErrorObj, refetch: refetchPurchases } =
    useListPurchasesQuery();
  const { data: refunds, isLoading: refundsLoading, isError: refundsError, error: refundsErrorObj, refetch: refetchRefunds } =
    useListRefundsQuery();
  const [createRefund, { isLoading: creating }] = useCreateRefundMutation();

  const [formError, setFormError] = useState<string | null>(null);
  const [lastResult, setLastResult] = useState<RefundResult | null>(null);

  const refundedByTransactionId = useMemo(() => {
    const map = new Map<string, number>();
    for (const r of refunds ?? []) {
      map.set(r.transactionId, (map.get(r.transactionId) ?? 0) + r.amountPaise);
    }
    return map;
  }, [refunds]);

  const refundableLegs = useMemo(
    () => buildRefundableLegs(purchases ?? [], refundedByTransactionId),
    [purchases, refundedByTransactionId],
  );

  // Looks up merchant/card context for a refund history row by matching
  // its transactionId back to the purchase legs already fetched above --
  // avoids adding a duplicate join to the backend just for display.
  const legContextByTransactionId = useMemo(() => {
    const map = new Map<string, { merchantLabel: string; cardName: string; bank: string }>();
    for (const purchase of purchases ?? []) {
      for (const leg of purchase.legs) {
        map.set(leg.id, { merchantLabel: purchase.merchantName ?? purchase.categoryName, cardName: leg.cardName, bank: leg.bank });
      }
    }
    return map;
  }, [purchases]);

  const sortedRefunds = useMemo(() => [...(refunds ?? [])].sort((a, b) => (a.date < b.date ? 1 : -1)), [refunds]);

  async function handleCreate(input: { transactionId: string; amountPaise: number; date: string }) {
    setFormError(null);
    setLastResult(null);
    try {
      const result = await createRefund(input).unwrap();
      setLastResult(result);
    } catch (err) {
      setFormError(errorMessage(err));
    }
  }

  const isLoading = purchasesLoading || refundsLoading;
  const isError = purchasesError || refundsError;

  return (
    <section className="purchases-page">
      <header className="cards-page-header">
        <h2>Refunds</h2>
      </header>

      {isLoading && <p className="status-message">Loading…</p>}

      {isError && !isLoading && (
        <div className="status-message status-error" role="alert">
          <p>Couldn't load refund data: {errorMessage(purchasesErrorObj ?? refundsErrorObj)}</p>
          <button
            type="button"
            onClick={() => {
              refetchPurchases();
              refetchRefunds();
            }}
          >
            Retry
          </button>
        </div>
      )}

      {!isLoading && !isError && <RefundForm legs={refundableLegs} onSubmit={handleCreate} submitting={creating} serverError={formError} />}

      {lastResult && (
        <div className="status-message refund-confirmation">
          <p>
            Refunded {formatPaiseAsRupees(lastResult.amountPaise)} ({lastResult.fullyRefunded ? 'fully refunded' : 'partial refund'}).
          </p>
          {lastResult.reward && (
            <p>
              Estimated reward reversed: {lastResult.reward.estimatedReversedPointsEarned} pts /{' '}
              {formatPaiseAsRupees(lastResult.reward.estimatedReversedCashbackPaise)} cashback.{' '}
              <span className="card-row-bank">{lastResult.reward.note}</span>
            </p>
          )}
          {lastResult.offerRedemptionReversed && <p>This purchase's offer redemption was also reversed (every leg is now fully refunded).</p>}
        </div>
      )}

      {!isLoading && !isError && (
        <>
          <h3>Refund history</h3>
          {sortedRefunds.length === 0 && <p className="status-message">No refunds recorded yet.</p>}
          {sortedRefunds.length > 0 && (
            <ul className="purchase-list">
              {sortedRefunds.map((refund) => {
                const context = legContextByTransactionId.get(refund.transactionId);
                return (
                  <li key={refund.id} className="purchase-row">
                    <div className="purchase-row-main">
                      <strong>{context?.merchantLabel ?? 'Purchase'}</strong>
                      <span className="card-row-bank">
                        {context ? `${context.cardName} (${context.bank})` : ''} · {refund.date}
                      </span>
                    </div>
                    <div className="purchase-legs">
                      <span className="purchase-total">{formatPaiseAsRupees(refund.amountPaise)}</span>
                    </div>
                  </li>
                );
              })}
            </ul>
          )}
        </>
      )}
    </section>
  );
}
