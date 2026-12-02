import { useContext, useRef } from 'react';
import { BoardHiddenContext } from './boardContext';
import { useBoard } from './store';

/**
 * A flight's git tick (bumped when its repo changes), held still while the board is hidden in
 * the tray, so panels nobody can see run no git. Shown again, it jumps to the latest tick, so
 * each panel refreshes once.
 */
export function useLiveTick(flightId: string | null): number {
  const hidden = useContext(BoardHiddenContext);
  const tick = useBoard((s) => (flightId ? (s.gitTicks[flightId] ?? 0) : 0));
  const held = useRef(tick);
  if (!hidden) held.current = tick;
  return held.current;
}
