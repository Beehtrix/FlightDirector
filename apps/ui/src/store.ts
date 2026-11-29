import type { FlightInfo } from '@fd/shared';
import { create } from 'zustand';

interface BoardState {
  /** Every flight the daemon has, in creation order, as last pushed by the daemon. */
  flights: FlightInfo[];
}

export const useBoard = create<BoardState>()(() => ({ flights: [] }));
