import type { FlightInfo } from '@fd/shared';
import type { DockviewApi } from 'dockview-react';
import { showFlight } from './dock';
import { flightTitle } from './layout';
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

/** Move a flight into its own window; its tile leaves the board. */
export function popOut(api: DockviewApi | null, flight: FlightInfo): void {
  const panel = api?.getPanel(flight.id);
  if (api && panel) api.removePanel(panel);
  void window.fd.popout(flight.id, flightTitle(flight.cwd));
}
