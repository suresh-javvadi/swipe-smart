import { type BaseQueryFn, createApi, type FetchArgs, fetchBaseQuery, type FetchBaseQueryError } from '@reduxjs/toolkit/query/react';
import { signedOut } from '../features/auth/authSlice';
import type { RootState } from './store';

// NestJS concept mirror: the API is served under /api (main.ts's global
// prefix). Vite's dev server proxies /api -> http://localhost:3000 (see
// vite.config.ts), so this can stay same-origin in dev and prod alike.
const request = fetchBaseQuery({
  baseUrl: '/api',
  prepareHeaders: (headers, { getState }) => {
    const { csrfToken } = (getState() as RootState).auth;
    if (csrfToken) headers.set('X-CSRF-Token', csrfToken);
  },
});

/** Sends the user back to the login screen when the API says the session is over. */
const requestAsUser: BaseQueryFn<string | FetchArgs, unknown, FetchBaseQueryError> = async (args, store, extra) => {
  const usedToken = (store.getState() as RootState).auth.csrfToken;
  const result = await request(args, store, extra);
  // Ignore an answer to a request that a previous session sent.
  const { status, csrfToken } = (store.getState() as RootState).auth;
  if (result.error?.status === 401 && status === 'signedIn' && csrfToken === usedToken) store.dispatch(signedOut({ expired: true }));
  return result;
};

export const api = createApi({
  reducerPath: 'api',
  baseQuery: requestAsUser,
  tagTypes: ['Card', 'Purchase', 'CardUsage', 'OpeningBalanceAdjustment', 'Refund', 'CardPayment', 'Category', 'Merchant', 'CardProduct'],
  endpoints: () => ({}),
});
