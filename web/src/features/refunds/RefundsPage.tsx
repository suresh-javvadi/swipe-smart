import { useMemo, useState } from 'react';
import { Card, EmptyState, ErrorState, ListSkeleton, PageHeader } from '../../components/ui';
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
    <section className="flex flex-col gap-5">
      <PageHeader title="Refunds" />

      {isLoading && <ListSkeleton rows={2} />}

      {isError && !isLoading && (
        <ErrorState
          message={`Couldn't load refund data: ${errorMessage(purchasesErrorObj ?? refundsErrorObj)}`}
          onRetry={() => {
            refetchPurchases();
            refetchRefunds();
          }}
        />
      )}

      {!isLoading && !isError && (
        <Card className="p-4 sm:p-6">
          <RefundForm legs={refundableLegs} onSubmit={handleCreate} submitting={creating} serverError={formError} />
        </Card>
      )}

      {lastResult && (
        <Card className="flex flex-col gap-1.5 border-emerald-200 bg-emerald-50 p-4">
          <p className="text-sm font-medium text-emerald-800">
            Refunded {formatPaiseAsRupees(lastResult.amountPaise)} ({lastResult.fullyRefunded ? 'fully refunded' : 'partial refund'}).
          </p>
          {lastResult.reward && (
            <p className="text-sm text-emerald-700">
              Estimated reward reversed: {lastResult.reward.estimatedReversedPointsEarned} pts /{' '}
              {formatPaiseAsRupees(lastResult.reward.estimatedReversedCashbackPaise)} cashback.{' '}
              <span className="text-emerald-600">{lastResult.reward.note}</span>
            </p>
          )}
          {lastResult.offerRedemptionReversed && (
            <p className="text-sm text-emerald-700">This purchase's offer redemption was also reversed (every leg is now fully refunded).</p>
          )}
        </Card>
      )}

      {!isLoading && !isError && (
        <div className="flex flex-col gap-3">
          <h2 className="text-sm font-semibold uppercase tracking-wide text-slate-500">Refund history</h2>
          {sortedRefunds.length === 0 && <EmptyState title="No refunds recorded yet" />}
          {sortedRefunds.length > 0 && (
            <ul className="flex flex-col gap-3">
              {sortedRefunds.map((refund) => {
                const context = legContextByTransactionId.get(refund.transactionId);
                return (
                  <li key={refund.id}>
                    <Card className="flex items-center justify-between gap-3 p-4">
                      <div>
                        <strong className="text-sm font-semibold text-slate-900">{context?.merchantLabel ?? 'Purchase'}</strong>
                        <p className="text-xs text-slate-500">
                          {context ? `${context.cardName} (${context.bank})` : ''} · {refund.date}
                        </p>
                      </div>
                      <span className="text-sm font-semibold text-slate-900">{formatPaiseAsRupees(refund.amountPaise)}</span>
                    </Card>
                  </li>
                );
              })}
            </ul>
          )}
        </div>
      )}
    </section>
  );
}
