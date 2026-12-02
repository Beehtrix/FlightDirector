// Constellations on the board (docs/SPEC.md, Constellation): members grouped under their
// constellation, kept pure so it can be tested.
import type { ConstellationRef, FlightInfo } from '@fd/shared';

export interface FlightGroup {
  /** The constellation, or null for the flights that belong to none. */
  constellation: ConstellationRef | null;
  /** The base branch the members were cut from, when known. */
  base: string | null;
  flights: FlightInfo[];
}

/**
 * Flights as groups: each constellation with its members, in the order its first member appears,
 * then the flights in no constellation. Member order is kept.
 */
export function groupByConstellation(flights: readonly FlightInfo[]): FlightGroup[] {
  const groups = new Map<string, FlightGroup>();
  const loose: FlightInfo[] = [];
  for (const f of flights) {
    const c = f.constellation;
    if (!c) {
      loose.push(f);
      continue;
    }
    const group = groups.get(c.id);
    if (group) {
      group.flights.push(f);
      group.base ??= f.worktree?.base ?? null;
    } else {
      groups.set(c.id, { constellation: c, base: f.worktree?.base ?? null, flights: [f] });
    }
  }
  return [
    ...groups.values(),
    ...(loose.length > 0 ? [{ constellation: null, base: null, flights: loose }] : []),
  ];
}
