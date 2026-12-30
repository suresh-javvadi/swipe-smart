import { createApi, fetchBaseQuery } from '@reduxjs/toolkit/query/react';

// NestJS concept mirror: the API is served under /api (main.ts's global
// prefix). Vite's dev server proxies /api -> http://localhost:3000 (see
// vite.config.ts), so this can stay same-origin in dev and prod alike.
export const api = createApi({
  reducerPath: 'api',
  baseQuery: fetchBaseQuery({ baseUrl: '/api' }),
  tagTypes: ['Card', 'Purchase', 'CardUsage', 'OpeningBalanceAdjustment', 'Refund', 'CardPayment', 'Category', 'Merchant', 'CardProduct'],
  endpoints: () => ({}),
});
