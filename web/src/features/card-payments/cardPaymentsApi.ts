import { api } from '../../app/api';
import type { CardPayment, CreateCardPaymentInput, UpdateCardPaymentInput } from './types';

// A payment changes the card's outstanding/available credit (computed
// live from CardPayment rows), so every write also invalidates 'Card' --
// the Cards list then refetches with the updated figures automatically.
// It never affects reward caps/offers, so 'CardUsage' is untouched.
export const cardPaymentsApi = api.injectEndpoints({
  endpoints: (builder) => ({
    listCardPayments: builder.query<CardPayment[], { cardId?: string } | void>({
      query: (args) => `/card-payments${args?.cardId ? `?cardId=${args.cardId}` : ''}`,
      providesTags: ['CardPayment'],
    }),
    createCardPayment: builder.mutation<CardPayment, CreateCardPaymentInput>({
      query: (body) => ({ url: '/card-payments', method: 'POST', body }),
      invalidatesTags: ['CardPayment', 'Card'],
    }),
    updateCardPayment: builder.mutation<CardPayment, { id: string; body: UpdateCardPaymentInput }>({
      query: ({ id, body }) => ({ url: `/card-payments/${id}`, method: 'PATCH', body }),
      invalidatesTags: ['CardPayment', 'Card'],
    }),
    deleteCardPayment: builder.mutation<void, { id: string; confirmOverLimit?: boolean }>({
      query: ({ id, confirmOverLimit }) => ({ url: `/card-payments/${id}${confirmOverLimit ? '?confirmOverLimit=true' : ''}`, method: 'DELETE' }),
      invalidatesTags: ['CardPayment', 'Card'],
    }),
  }),
});

export const {
  useListCardPaymentsQuery,
  useCreateCardPaymentMutation,
  useUpdateCardPaymentMutation,
  useDeleteCardPaymentMutation,
} = cardPaymentsApi;
