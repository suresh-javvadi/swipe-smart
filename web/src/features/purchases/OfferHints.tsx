import { Button } from '../../components/ui';
import { formatPaiseAsRupees } from '../cards/money';
import type { BlockedOffer, ShopOffer } from './types';

/** Shops selling the same kind of thing where a card offer beats the best pick. */
export function OtherShops({ shops, onUse }: { shops: ShopOffer[]; onUse: (shop: ShopOffer) => void }) {
  if (shops.length === 0) return null;
  return (
    <section aria-label="Save more at another shop" className="flex flex-col gap-2 rounded-xl border border-amber-200 bg-amber-50 p-4">
      <h3 className="text-sm font-semibold text-slate-900">Save more at another shop</h3>
      <ul className="flex flex-col gap-3">
        {shops.map((shop) => (
          <li key={shop.merchantId} className="flex flex-wrap items-center justify-between gap-2">
            <div className="min-w-0">
              <p className="text-sm text-slate-800">
                <strong className="font-semibold">{shop.merchantName}</strong> with {shop.cardName}: pay{' '}
                <strong className="font-semibold">{formatPaiseAsRupees(shop.payablePaise)}</strong>
              </p>
              <p className="text-xs text-slate-600">
                {shop.offer?.title} · Est. value {formatPaiseAsRupees(shop.estimatedValuePaise)}
              </p>
            </div>
            <Button type="button" size="sm" onClick={() => onUse(shop)}>
              Buy there
            </Button>
          </li>
        ))}
      </ul>
    </section>
  );
}

function why({ blocker }: BlockedOffer): string {
  switch (blocker.kind) {
    case 'MIN_SPEND':
      return `Spend ${formatPaiseAsRupees(blocker.missingPaise)} more to get it.`;
    case 'USED_UP':
      return blocker.usesPerMonth === 1 ? 'Already used this month.' : `All ${blocker.usesPerMonth} uses are gone this month.`;
    case 'PAST_SPEND':
      return `Needs ${formatPaiseAsRupees(blocker.missingPaise)} more spent on this card in the last ${blocker.months} months, going by purchases saved here.`;
  }
}

/** Offers for this kind of purchase that can't be used right now, so their absence isn't a mystery. */
export function BlockedOffers({ offers }: { offers: BlockedOffer[] }) {
  if (offers.length === 0) return null;
  return (
    <section aria-label="Offers you can't use yet" className="flex flex-col gap-1.5 rounded-xl border border-slate-200 bg-slate-50 p-4">
      <h3 className="text-sm font-semibold text-slate-700">Offers you can't use right now</h3>
      <ul className="flex flex-col gap-1.5">
        {offers.map((offer) => (
          <li key={`${offer.cardName}-${offer.offerId}`} className="text-xs text-slate-600">
            <span className="font-medium text-slate-800">
              {offer.merchantName} with {offer.cardName}:
            </span>{' '}
            {offer.title}. {why(offer)}
          </li>
        ))}
      </ul>
    </section>
  );
}
