import { Badge, ErrorState, ProgressBar } from '../../components/ui';
import { useGetCardUsageQuery } from './cardsApi';

function errorMessage(err: unknown): string {
  if (err && typeof err === 'object' && 'data' in err) {
    const data = (err as { data?: unknown }).data;
    if (data && typeof data === 'object' && 'message' in data) {
      const message = (data as { message?: unknown }).message;
      if (typeof message === 'string') return message;
    }
  }
  return "Couldn't load usage. Please try again.";
}

function formatCapValue(value: number, unit: 'POINTS' | 'PAISE'): string {
  return unit === 'PAISE' ? `₹${(value / 100).toFixed(2)}` : `${value} pts`;
}

/** Reward-cap and offer-use tracking for one card, fetched only while expanded. */
export function CardUsagePanel({ cardId }: { cardId: string }) {
  const { data, isLoading, isError, error, refetch } = useGetCardUsageQuery(cardId);

  if (isLoading) return <p className="text-sm text-slate-500">Loading usage…</p>;

  if (isError) return <ErrorState message={errorMessage(error)} onRetry={refetch} />;

  if (!data) return null;

  if (!data.productName) {
    return <p className="text-sm text-slate-500">This card isn't linked to a bank product, so there are no reward caps or offers to track.</p>;
  }

  return (
    <div className="flex flex-col gap-5">
      <p className="text-sm font-semibold text-slate-800">{data.productName}</p>

      <div className="flex flex-col gap-3">
        <h4 className="text-xs font-semibold uppercase tracking-wide text-slate-500">Reward caps this month</h4>
        {data.caps.length === 0 && <p className="text-sm text-slate-500">No reward caps on this card.</p>}
        {data.caps.length > 0 && (
          <ul className="flex flex-col gap-3">
            {data.caps.map((cap) => {
              const percentUsed = cap.limit > 0 ? Math.min(100, Math.round((cap.used / cap.limit) * 100)) : 0;
              return (
                <li key={cap.capGroupId} className="flex flex-col gap-1.5 rounded-lg bg-white p-3 shadow-sm">
                  <div className="flex flex-wrap items-baseline justify-between gap-1">
                    <strong className="text-sm text-slate-800">{cap.name}</strong>
                    <span className="text-xs text-slate-500">
                      {formatCapValue(cap.used, cap.unit)} of {formatCapValue(cap.limit, cap.unit)} used
                    </span>
                  </div>
                  <ProgressBar percent={percentUsed} full={percentUsed >= 100} />
                  <span className="text-xs text-slate-500">{formatCapValue(cap.remaining, cap.unit)} remaining</span>
                </li>
              );
            })}
          </ul>
        )}
      </div>

      <div className="flex flex-col gap-3">
        <h4 className="text-xs font-semibold uppercase tracking-wide text-slate-500">Offers</h4>
        {data.offers.length === 0 && <p className="text-sm text-slate-500">No offers on this card.</p>}
        {data.offers.length > 0 && (
          <ul className="flex flex-col gap-3">
            {data.offers.map((offer) => (
              <li key={offer.offerId} className="flex flex-col gap-1 rounded-lg bg-white p-3 shadow-sm">
                <div className="flex flex-wrap items-center gap-2">
                  <strong className="text-sm text-slate-800">{offer.title}</strong>
                  <span className="text-xs text-slate-500">{offer.merchantName}</span>
                  {offer.isExpired && <Badge>Expired</Badge>}
                  {offer.isUpcoming && <Badge>Not yet valid</Badge>}
                </div>
                <span className="text-xs text-slate-500">
                  {offer.usesPerMonth === null
                    ? 'Unlimited uses this month'
                    : `${offer.usesThisMonth} of ${offer.usesPerMonth} uses this month (${offer.usesRemaining} left)`}
                </span>
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>
  );
}
