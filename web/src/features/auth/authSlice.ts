import { createSlice, type PayloadAction } from '@reduxjs/toolkit';

/** What the API says about who is logged in. The session itself is in a cookie no script can read. */
export interface SessionInfo {
  user: { email: string } | null;
  csrfToken: string | null;
  ownerSetupPending: boolean;
  registrationOpen: boolean;
}

interface AuthState {
  status: 'loading' | 'failed' | 'signedOut' | 'signedIn';
  email: string | null;
  /** Sent back with every write; useless to anyone without the cookie. */
  csrfToken: string | null;
  ownerSetupPending: boolean;
  registrationOpen: boolean;
  expired: boolean;
}

const initialState: AuthState = { status: 'loading', email: null, csrfToken: null, ownerSetupPending: false, registrationOpen: true, expired: false };

const authSlice = createSlice({
  name: 'auth',
  initialState,
  reducers: {
    sessionLoading: () => initialState,
    sessionFailed: () => ({ ...initialState, status: 'failed' as const }),
    sessionLoaded: (_state, { payload }: PayloadAction<SessionInfo>): AuthState => ({
      status: payload.user ? 'signedIn' : 'signedOut',
      email: payload.user?.email ?? null,
      csrfToken: payload.csrfToken,
      ownerSetupPending: payload.ownerSetupPending,
      registrationOpen: payload.registrationOpen,
      expired: false,
    }),
    signedOut: (state, { payload }: PayloadAction<{ expired: boolean }>): AuthState => ({
      ...initialState,
      status: 'signedOut',
      registrationOpen: state.registrationOpen,
      expired: payload.expired,
    }),
  },
});

export const { sessionLoading, sessionFailed, sessionLoaded, signedOut } = authSlice.actions;
export default authSlice.reducer;
