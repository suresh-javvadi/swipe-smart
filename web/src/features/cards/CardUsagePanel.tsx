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

  if (isLoading) return <p className="status-message">Loading usage…</p>;

  if (isError) {
    return (
      <div className="status-message status-error" role="alert">
        <p>{errorMessage(error)}</p>
        <button type="button" onClick={() => refetch()}>
          Retry
        </button>
      </div>
    );
  }

  if (!data) return null;

  if (!data.productName) {
    return <p className="status-message">This card isn't linked to a bank product, so there are no reward caps or offers to track.</p>;
  }

  return (
    <div className="usage-panel">
      <p className="usage-panel-product">{data.productName}</p>

      <div className="usage-section">
        <h4>Reward caps this month</h4>
        {data.caps.length === 0 && <p className="status-message">No reward caps on this card.</p>}
        {data.caps.length > 0 && (
          <ul className="usage-list">
            {data.caps.map((cap) => {
              const percentUsed = cap.limit > 0 ? Math.min(100, Math.round((cap.used / cap.limit) * 100)) : 0;
              return (
                <li key={cap.capGroupId} className="usage-row">
                  <div className="usage-row-main">
                    <strong>{cap.name}</strong>
                    <span>
                      {formatCapValue(cap.used, cap.unit)} of {formatCapValue(cap.limit, cap.unit)} used
                    </span>
                  </div>
                  <div className="usage-bar" aria-hidden="true">
                    <div className={`usage-bar-fill${percentUsed >= 100 ? ' usage-bar-full' : ''}`} style={{ width: `${percentUsed}%` }} />
                  </div>
                  <span className="usage-remaining">{formatCapValue(cap.remaining, cap.unit)} remaining</span>
                </li>
              );
            })}
          </ul>
        )}
      </div>

      <div className="usage-section">
        <h4>Offers</h4>
        {data.offers.length === 0 && <p className="status-message">No offers on this card.</p>}
        {data.offers.length > 0 && (
          <ul className="usage-list">
            {data.offers.map((offer) => (
              <li key={offer.offerId} className="usage-row">
                <div className="usage-row-main">
                  <strong>{offer.title}</strong>
                  <span className="card-row-bank">{offer.merchantName}</span>
                  {offer.isExpired && <span className="badge badge-muted">Expired</span>}
                  {offer.isUpcoming && <span className="badge badge-muted">Not yet valid</span>}
                </div>
                <span>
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
