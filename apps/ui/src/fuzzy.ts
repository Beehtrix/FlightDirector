import type { FlightInfo, FlightStatus } from '@fd/shared';
import { flightTitle } from './layout';

/**
 * How well `query` matches `text` as letters in order (case-insensitive), or null if it does
 * not. Consecutive letters and letters at the start of a word score higher.
 */
export function fuzzyScore(query: string, text: string): number | null {
  const q = query.toLowerCase();
  const t = text.toLowerCase();
  let score = 0;
  let from = 0;
  let prev = -2;
  for (const ch of q) {
    const i = t.indexOf(ch, from);
    if (i < 0) return null;
    score += 1;
    if (i === prev + 1) score += 5;
    if (i === 0 || /[\s\\/_.-]/.test(t[i - 1] ?? '')) score += 3;
    prev = i;
    from = i + 1;
  }
  return score;
}

/** Order with no query: what wants the user first. */
const URGENCY: Partial<Record<FlightStatus, number>> = { 'needs-you': 0, done: 1, working: 2 };

/**
 * Flights for the switcher. With a query, those whose folder name (preferred) or path matches,
 * best first; without one, blocked, then finished, then the rest by name.
 */
export function rankFlights(flights: readonly FlightInfo[], query: string): FlightInfo[] {
  const q = query.trim();
  if (q === '') {
    return [...flights].sort(
      (a, b) =>
        (URGENCY[a.status] ?? 3) - (URGENCY[b.status] ?? 3) ||
        flightTitle(a.cwd).localeCompare(flightTitle(b.cwd)),
    );
  }
  const scored: { flight: FlightInfo; score: number }[] = [];
  for (const flight of flights) {
    const byName = fuzzyScore(q, flightTitle(flight.cwd));
    const byPath = fuzzyScore(q, flight.cwd);
    if (byName === null && byPath === null) continue;
    // A name match beats a path match.
    scored.push({ flight, score: Math.max((byName ?? -Infinity) + 10, byPath ?? -Infinity) });
  }
  return scored.sort((a, b) => b.score - a.score).map((s) => s.flight);
}
