import type { FlightInfo, FlightRecord, LayoutsState } from '@fd/shared';
import { create } from 'zustand';

interface BoardState {
  /** Every flight the daemon has, in creation order, as last pushed by the daemon. */
  flights: FlightInfo[];
  /** Saved layouts, loaded from the daemon on start and written back on every change. */
  layouts: LayoutsState;
  /** Previous flights offered for resume, until resumed or dismissed. */
  resumable: FlightRecord[];
  /** Bumped per flight when the daemon says its repo changed; git views refetch on change. */
  gitTicks: Record<string, number>;
}

export const useBoard = create<BoardState>()(() => ({
  flights: [],
  layouts: { last: null, saved: [] },
  resumable: [],
  gitTicks: {},
}));
