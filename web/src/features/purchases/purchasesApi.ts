import { api } from '../../app/api';
import type { Category, Merchant, Purchase, RecommendationResult, RecommendPurchaseInput, UpsertPurchaseInput } from './types';

// A purchase changes a card's outstanding/available credit (computed live
// from Transaction rows), so create/update/delete also invalidate 'Card' --
// the Cards list screen then refetches with the new figures automatically.
export const purchasesApi = api.injectEndpoints({
  endpoints: (builder) => ({
    listPurchases: builder.query<Purchase[], void>({
      query: () => '/purchases',
      providesTags: ['Purchase'],
    }),
    createPurchase: builder.mutation<Purchase, UpsertPurchaseInput>({
      query: (body) => ({ url: '/purchases', method: 'POST', body }),
      invalidatesTags: ['Purchase', 'Card', 'CardUsage'],
    }),
    updatePurchase: builder.mutation<Purchase, { id: string; body: UpsertPurchaseInput }>({
      query: ({ id, body }) => ({ url: `/purchases/${id}`, method: 'PATCH', body }),
      invalidatesTags: ['Purchase', 'Card', 'CardUsage'],
    }),
    deletePurchase: builder.mutation<void, string>({
      query: (id) => ({ url: `/purchases/${id}`, method: 'DELETE' }),
      invalidatesTags: ['Purchase', 'Card', 'CardUsage'],
    }),
    // Read-only: never invalidates anything, because it never writes anything.
    recommendPurchase: builder.mutation<RecommendationResult, RecommendPurchaseInput>({
      query: (body) => ({ url: '/purchases/recommend', method: 'POST', body }),
    }),
    listCategories: builder.query<Category[], void>({
      query: () => '/categories',
    }),
    listMerchants: builder.query<Merchant[], void>({
      query: () => '/merchants',
    }),
  }),
});

export const {
  useListPurchasesQuery,
  useCreatePurchaseMutation,
  useUpdatePurchaseMutation,
  useDeletePurchaseMutation,
  useRecommendPurchaseMutation,
  useListCategoriesQuery,
  useListMerchantsQuery,
} = purchasesApi;
