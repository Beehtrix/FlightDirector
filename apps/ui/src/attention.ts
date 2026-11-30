import type { FlightId, FlightInfo, FlightStatus } from '@fd/shared';

/** Statuses "next flight" visits, most urgent first. Idle flights have already been seen. */
const VISIT: readonly FlightStatus[] = ['needs-you', 'done'];

/**
 * The flight the next-flight hotkey should jump to: blocked flights first, then finished runs not
 * yet seen, oldest first within each, never the focused flight. Null when nothing wants the user.
 */
export function nextFlight(
  flights: readonly FlightInfo[],
  focusedId: FlightId | null,
): FlightInfo | null {
  for (const status of VISIT) {
    const waiting = flights
      .filter((f) => f.status === status && f.id !== focusedId)
      .sort((a, b) => a.statusSince - b.statusSince);
    if (waiting[0]) return waiting[0];
  }
  return null;
}
