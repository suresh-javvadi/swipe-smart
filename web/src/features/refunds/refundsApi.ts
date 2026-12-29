import { api } from '../../app/api';
import type { CreateRefundInput, Refund, RefundResult } from './types';

export const refundsApi = api.injectEndpoints({
  endpoints: (builder) => ({
    listRefunds: builder.query<Refund[], void>({
      query: () => '/refunds',
      providesTags: ['Refund'],
    }),
    // A refund changes the refunded leg's Purchase (edit/delete become
    // blocked), the card's outstanding/available credit, and -- when a
    // reward rule applied -- its cap usage, so all four tags invalidate.
    createRefund: builder.mutation<RefundResult, CreateRefundInput>({
      query: (body) => ({ url: '/refunds', method: 'POST', body }),
      invalidatesTags: ['Refund', 'Purchase', 'Card', 'CardUsage'],
    }),
  }),
});

export const { useListRefundsQuery, useCreateRefundMutation } = refundsApi;
