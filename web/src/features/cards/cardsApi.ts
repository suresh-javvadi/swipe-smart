import { api } from '../../app/api';
import type { AdjustOpeningBalanceInput, Card, CardProduct, CreateCardInput, OpeningBalanceAdjustment, UnlinkSharedLimitInput, UpdateCardInput } from './types';
import type { CardUsage } from './usageTypes';

// RTK Query concept: injectEndpoints adds these to the base `api` slice.
// providesTags/invalidatesTags drive automatic refetching -- creating,
// updating, archiving or deleting a card invalidates the 'Card' list tag,
// so the cards list screen refetches without any manual dispatch.
export const cardsApi = api.injectEndpoints({
  endpoints: (builder) => ({
    listCards: builder.query<Card[], { includeArchived: boolean }>({
      query: ({ includeArchived }) => `/cards${includeArchived ? '?includeArchived=true' : ''}`,
      providesTags: ['Card'],
    }),
    createCard: builder.mutation<Card, CreateCardInput>({
      query: (body) => ({ url: '/cards', method: 'POST', body }),
      invalidatesTags: ['Card'],
    }),
    updateCard: builder.mutation<Card, { id: string; body: UpdateCardInput }>({
      query: ({ id, body }) => ({ url: `/cards/${id}`, method: 'PATCH', body }),
      // Changing a card's linked product changes its reward caps/offers,
      // so this must invalidate 'CardUsage' too, not just 'Card'.
      invalidatesTags: ['Card', 'CardUsage'],
    }),
    linkSharedLimit: builder.mutation<Card, { id: string; withCardId: string }>({
      query: ({ id, withCardId }) => ({ url: `/cards/${id}/shared-limit/link`, method: 'POST', body: { withCardId } }),
      invalidatesTags: ['Card'],
    }),
    changeSharedLimit: builder.mutation<Card, { id: string; limitPaise: number }>({
      query: ({ id, limitPaise }) => ({ url: `/cards/${id}/shared-limit`, method: 'PATCH', body: { limitPaise } }),
      invalidatesTags: ['Card'],
    }),
    unlinkSharedLimit: builder.mutation<Card, { id: string; body: UnlinkSharedLimitInput }>({
      query: ({ id, body }) => ({ url: `/cards/${id}/shared-limit/unlink`, method: 'POST', body }),
      invalidatesTags: ['Card'],
    }),
    adjustOpeningBalance: builder.mutation<Card, { id: string; body: AdjustOpeningBalanceInput }>({
      query: ({ id, body }) => ({ url: `/cards/${id}/opening-balance-adjustments`, method: 'POST', body }),
      invalidatesTags: ['Card', 'OpeningBalanceAdjustment'],
    }),
    listOpeningBalanceAdjustments: builder.query<OpeningBalanceAdjustment[], string>({
      query: (id) => `/cards/${id}/opening-balance-adjustments`,
      providesTags: ['OpeningBalanceAdjustment'],
    }),
    resolveBank: builder.query<{ bankKey: string }, string>({
      query: (name) => `/banks/resolve?name=${encodeURIComponent(name)}`,
    }),
    archiveCard: builder.mutation<Card, string>({
      query: (id) => ({ url: `/cards/${id}/archive`, method: 'POST' }),
      invalidatesTags: ['Card'],
    }),
    deleteCard: builder.mutation<void, string>({
      query: (id) => ({ url: `/cards/${id}`, method: 'DELETE' }),
      invalidatesTags: ['Card'],
    }),
    // Reward-cap and offer-use tracking for one card. Tagged separately
    // from 'Card' (not every Card write changes usage, but every write
    // that can -- a purchase create/update/delete -- invalidates both).
    getCardUsage: builder.query<CardUsage, string>({
      query: (id) => `/cards/${id}/usage`,
      providesTags: (_result, _error, id) => [{ type: 'CardUsage', id }],
    }),
    // Catalogue read, not a 'Card' concern -- never invalidated by a card
    // write; the catalogue itself only ever changes via prisma/seed.ts.
    listCardProducts: builder.query<CardProduct[], void>({
      query: () => '/card-products',
    }),
  }),
});

export const {
  useListCardsQuery,
  useCreateCardMutation,
  useUpdateCardMutation,
  useLinkSharedLimitMutation,
  useChangeSharedLimitMutation,
  useUnlinkSharedLimitMutation,
  useAdjustOpeningBalanceMutation,
  useListOpeningBalanceAdjustmentsQuery,
  useResolveBankQuery,
  useArchiveCardMutation,
  useDeleteCardMutation,
  useGetCardUsageQuery,
  useListCardProductsQuery,
} = cardsApi;
