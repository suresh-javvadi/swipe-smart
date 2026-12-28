import { configureStore } from '@reduxjs/toolkit';
import { setupListeners } from '@reduxjs/toolkit/query';
import { api } from './api';
import appReducer from './appSlice';

export const store = configureStore({
  reducer: {
    app: appReducer,
    [api.reducerPath]: api.reducer,
    // further feature slices (transactions, bestCard, bills, ...) get added here
  },
  middleware: (getDefaultMiddleware) => getDefaultMiddleware().concat(api.middleware),
});

// RTK Query concept: setupListeners wires window focus/reconnect events
// to refetch-on-mount behavior (refetchOnFocus/refetchOnReconnect).
setupListeners(store.dispatch);

export type RootState = ReturnType<typeof store.getState>;
export type AppDispatch = typeof store.dispatch;
