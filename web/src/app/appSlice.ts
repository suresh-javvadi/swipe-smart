import { createSlice } from '@reduxjs/toolkit';

// Placeholder slice so the store has at least one reducer (Redux Toolkit's
// combineReducers errors on an empty reducer map). Real feature slices
// (cards, transactions, bestCard, bills, ...) replace this as they land.
const appSlice = createSlice({
  name: 'app',
  initialState: { ready: true },
  reducers: {},
});

export default appSlice.reducer;
