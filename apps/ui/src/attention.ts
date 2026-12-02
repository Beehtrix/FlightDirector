import type { FlightId, FlightInfo, HoustonState } from '@fd/shared';
import { flightLabel } from './layout';

/**
 * Whether the flight has news the user has not looked at: a finished run, or a crash. Focusing it
 * marks it seen. Idle flights have already been seen.
 */
export function unseen(flight: FlightInfo): boolean {
  return flight.status === 'done' || (flight.status === 'error' && !flight.crashSeen);
}

/** What "next flight" visits, most urgent first: blocked, then finished runs, then crashes. */
const VISIT: readonly ((f: FlightInfo) => boolean)[] = [
  (f) => f.status === 'needs-you',
  (f) => f.status === 'done',
  (f) => f.status === 'error' && !f.crashSeen,
];

/**
 * The flight the next-flight hotkey should jump to: blocked flights first, then finished runs not
 * yet seen, then crashes not yet seen, oldest first within each, never the focused flight. Null
 * when nothing wants the user.
 */
export function nextFlight(
  flights: readonly FlightInfo[],
  focusedId: FlightId | null,
): FlightInfo | null {
  for (const wanted of VISIT) {
    const waiting = flights
      .filter((f) => wanted(f) && f.id !== focusedId)
      .sort((a, b) => a.statusSince - b.statusSince);
    if (waiting[0]) return waiting[0];
  }
  return null;
}

/**
 * What Houston tells Electron main: the flights that need the user, the crashes not yet seen, and
 * the finished runs, each without muted flights, plus how many flights are still running.
 */
export function houstonState(flights: readonly FlightInfo[], toastDone = false): HoustonState {
  return {
    blocked: flights
      .filter((f) => f.status === 'needs-you' && !f.muted)
      .map((f) => ({ id: f.id, name: flightLabel(f), notice: f.notice })),
    crashed: flights
      .filter((f) => f.status === 'error' && !f.crashSeen && !f.muted)
      .map((f) => ({ id: f.id, name: flightLabel(f), exitCode: f.exit?.exitCode ?? 0 })),
    done: flights
      .filter((f) => f.status === 'done' && !f.muted)
      .map((f) => ({
        id: f.id,
        name: flightLabel(f),
        ...(f.summary ? { summary: f.summary } : {}),
      })),
    ...(toastDone ? { toastDone } : {}),
    active: flights.filter((f) => f.exit === null).length,
  };
}
