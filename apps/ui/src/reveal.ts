import type { FlightInfo } from '@fd/shared';
import type { DockviewApi } from 'dockview-react';
import { showFlight, vacateFlightTile } from './dock';
import { flightLabel } from './layout';
import { useBoard } from './store';

/** The flights the board may place in tiles: all but those in their own pop-out windows. */
export function onBoardOnly(list: readonly FlightInfo[]): FlightInfo[] {
  const popped = new Set(useBoard.getState().poppedOut);
  return list.filter((f) => !popped.has(f.id));
}

/** Show a flight: focus its pop-out window if it has one, otherwise show it on the board. */
export function revealFlight(
  api: DockviewApi | null,
  flight: FlightInfo,
  target?: Parameters<typeof showFlight>[2],
): void {
  if (useBoard.getState().poppedOut.includes(flight.id)) window.fd.focusPopout(flight.id);
  else if (api) showFlight(api, flight, target);
}

/** Move a flight into its own window; its tile stays, empty, for when that window closes. */
export function popOut(api: DockviewApi | null, flight: FlightInfo): void {
  if (api) vacateFlightTile(api, flight.id);
  void window.fd.popout(flight.id, flightLabel(flight));
}
