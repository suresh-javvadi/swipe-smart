import { api } from '../../app/api';
import type { AppDispatch } from '../../app/store';
import { type SessionInfo, sessionFailed, sessionLoaded, sessionLoading, signedOut } from './authSlice';

interface Credentials {
  email: string;
  password: string;
}

export const authApi = api.injectEndpoints({
  endpoints: (builder) => ({
    getSession: builder.query<SessionInfo, void>({ query: () => '/auth/session' }),
    login: builder.mutation<SessionInfo, Credentials>({
      query: (body) => ({ url: '/auth/login', method: 'POST', body }),
      onQueryStarted: (_args, { dispatch, queryFulfilled }) => queryFulfilled.then(({ data }) => void dispatch(sessionLoaded(data)), () => undefined),
    }),
    register: builder.mutation<SessionInfo, Credentials>({
      query: (body) => ({ url: '/auth/register', method: 'POST', body }),
      onQueryStarted: (_args, { dispatch, queryFulfilled }) => queryFulfilled.then(({ data }) => void dispatch(sessionLoaded(data)), () => undefined),
    }),
    logout: builder.mutation<void, { everywhere: boolean }>({
      query: ({ everywhere }) => ({ url: everywhere ? '/auth/logout-all' : '/auth/logout', method: 'POST' }),
      onQueryStarted: (_args, { dispatch, queryFulfilled }) => queryFulfilled.then(() => void dispatch(signedOut({ expired: false })), () => undefined),
    }),
  }),
});

export const { useLoginMutation, useRegisterMutation, useLogoutMutation } = authApi;

/** Asks the API who is logged in, on page load and when the user retries. */
export async function loadSession(dispatch: AppDispatch): Promise<void> {
  dispatch(sessionLoading());
  const { data } = await dispatch(authApi.endpoints.getSession.initiate(undefined, { subscribe: false, forceRefetch: true }));
  dispatch(data ? sessionLoaded(data) : sessionFailed());
}
