import type { FlightInfo, LayoutsState } from '@fd/shared';
import { create } from 'zustand';

interface BoardState {
  /** Every flight the daemon has, in creation order, as last pushed by the daemon. */
  flights: FlightInfo[];
  /** Saved layouts, loaded from the daemon on start and written back on every change. */
  layouts: LayoutsState;
}

export const useBoard = create<BoardState>()(() => ({
  flights: [],
  layouts: { last: null, saved: [] },
}));
