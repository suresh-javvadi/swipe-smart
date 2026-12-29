// Mirrors api/src/cards/cards.service.ts's CardUsage/CardCapUsage/CardOfferUsage.
export interface CardCapUsage {
  capGroupId: string;
  name: string;
  unit: 'POINTS' | 'PAISE';
  period: 'CALENDAR_MONTH' | 'STATEMENT_CYCLE';
  limit: number;
  used: number;
  remaining: number;
}

export interface CardOfferUsage {
  offerId: string;
  title: string;
  merchantName: string;
  validFrom: string;
  validTo: string | null;
  isExpired: boolean;
  isUpcoming: boolean;
  usesPerMonth: number | null;
  usesThisMonth: number;
  usesRemaining: number | null;
}

export interface CardUsage {
  cardId: string;
  productName: string | null;
  pointsUnitName: string | null;
  asOfDate: string;
  caps: CardCapUsage[];
  offers: CardOfferUsage[];
}
