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
      invalidatesTags: ['Purchase', 'Card', 'CardUsage', 'CardProduct'],
    }),
    updatePurchase: builder.mutation<Purchase, { id: string; body: UpsertPurchaseInput }>({
      query: ({ id, body }) => ({ url: `/purchases/${id}`, method: 'PATCH', body }),
      invalidatesTags: ['Purchase', 'Card', 'CardUsage', 'CardProduct'],
    }),
    deletePurchase: builder.mutation<void, string>({
      query: (id) => ({ url: `/purchases/${id}`, method: 'DELETE' }),
      invalidatesTags: ['Purchase', 'Card', 'CardUsage', 'CardProduct'],
    }),
    // A query although it is a POST: it only reads.
    recommendPurchase: builder.query<RecommendationResult, RecommendPurchaseInput>({
      query: (body) => ({ url: '/purchases/recommend', method: 'POST', body }),
      providesTags: ['Purchase', 'Card', 'CardProduct'],
    }),
    listCategories: builder.query<Category[], void>({
      query: () => '/categories',
      providesTags: ['Category'],
    }),
    createCategory: builder.mutation<Category, { name: string }>({
      query: (body) => ({ url: '/categories', method: 'POST', body }),
      invalidatesTags: ['Category'],
    }),
    listMerchants: builder.query<Merchant[], void>({
      query: () => '/merchants',
      providesTags: ['Merchant'],
    }),
    createMerchant: builder.mutation<Merchant, { name: string; defaultCategoryId: string }>({
      query: (body) => ({ url: '/merchants', method: 'POST', body }),
      invalidatesTags: ['Merchant'],
    }),
  }),
});

export const {
  useListPurchasesQuery,
  useCreatePurchaseMutation,
  useUpdatePurchaseMutation,
  useDeletePurchaseMutation,
  useRecommendPurchaseQuery,
  useListCategoriesQuery,
  useCreateCategoryMutation,
  useListMerchantsQuery,
  useCreateMerchantMutation,
} = purchasesApi;
