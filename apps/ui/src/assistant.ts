// The Assistant in the UI (docs/SPEC.md, Assistant): the one flight with the role `assistant` is
// not one of the user's flights. It has a pinned row of its own and is left out of the flight
// list and everything that acts on several flights at once. Kept pure so it can be tested.
import type { FlightInfo } from '@fd/shared';

export const isAssistant = (flight: Pick<FlightInfo, 'role'>): boolean =>
  flight.role === 'assistant';

/** The Assistant's flight, running or exited, if there is one. */
export function assistantOf(flights: readonly FlightInfo[]): FlightInfo | null {
  return flights.find(isAssistant) ?? null;
}

/** The user's own flights: the same array when the Assistant is not among them. */
export function withoutAssistant<T extends Pick<FlightInfo, 'role'>>(flights: T[]): T[] {
  return flights.some(isAssistant) ? flights.filter((f) => !isAssistant(f)) : flights;
}

/**
 * What the Assistant's pinned row shows: nothing while it is off; its flight while it runs; Start
 * Assistant once it has exited or has not started; and the sign-in when it has not started
 * because Claude Code is signed out.
 */
export type AssistantRowState = 'off' | 'running' | 'stopped' | 'signedOut' | 'notStarted';

export function assistantRowState(at: {
  enabled: boolean;
  flight: Pick<FlightInfo, 'exit'> | null;
  /** Claude Code is known to be signed out. */
  signedOut: boolean;
}): AssistantRowState {
  if (!at.enabled) return 'off';
  if (at.flight) return at.flight.exit ? 'stopped' : 'running';
  return at.signedOut ? 'signedOut' : 'notStarted';
}
