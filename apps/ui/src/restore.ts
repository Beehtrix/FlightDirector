import type { DockLayout, FlightId, FlightInfo } from '@fd/shared';
import type { DockviewApi, GroupviewPanelState, SerializedDockview } from 'dockview-react';
import { EMPTY, emptyPanelId, FLIGHT, type FlightParams, fillEmptyTiles } from './dock';
import { flightTitle } from './layout';

interface GridNode {
  type: 'leaf' | 'branch';
  data: unknown;
}

interface GroupState {
  views: string[];
  activeView?: string;
}

/**
 * Fit a saved layout to the flights the daemon has now. Flight ids change when the daemon
 * restarts, so a panel keeps its flight if it still exists, otherwise takes a live flight in the
 * same folder, otherwise becomes an empty tile. Empty tiles get fresh ids. Returns a new layout.
 */
export function remapLayout(
  layout: SerializedDockview,
  flights: readonly FlightInfo[],
): SerializedDockview {
  const out = structuredClone(layout);
  const byId = new Map(flights.map((f) => [f.id, f]));
  const states = Object.values(out.panels);

  // Exact matches first, so they are never taken by another panel's folder match.
  const used = new Set<FlightId>();
  for (const state of states) {
    const id = flightParams(state)?.flightId;
    if (id && byId.has(id)) used.add(id);
  }

  const ids = new Map<string, string>();
  const panels: Record<string, GroupviewPanelState> = {};
  for (const state of states) {
    const params = flightParams(state);
    let flight = params ? byId.get(params.flightId) : undefined;
    if (params && !flight) {
      flight = flights.find((f) => f.exit === null && f.cwd === params.cwd && !used.has(f.id));
      if (flight) used.add(flight.id);
    }
    const next: GroupviewPanelState = flight
      ? {
          ...state,
          id: flight.id,
          contentComponent: FLIGHT,
          title: flightTitle(flight.cwd),
          params: { flightId: flight.id, cwd: flight.cwd } satisfies FlightParams,
        }
      : { id: emptyPanelId(), contentComponent: EMPTY, title: 'Empty' };
    ids.set(state.id, next.id);
    panels[next.id] = next;
  }
  out.panels = panels;

  const visit = (node: GridNode) => {
    if (node.type === 'branch') {
      for (const child of node.data as GridNode[]) visit(child);
      return;
    }
    const group = node.data as GroupState;
    group.views = group.views.map((v) => ids.get(v) ?? v);
    if (group.activeView) group.activeView = ids.get(group.activeView) ?? group.activeView;
  };
  visit(out.grid.root as GridNode);
  return out;
}

/**
 * Load a saved layout onto the board, fitted to the current flights, then fill its empty tiles
 * with hidden flights. Returns false, leaving the board empty, if dockview rejects the layout
 * (for example one saved by an older dockview) or it has no tiles, which happens when every tab
 * was closed before it was saved. The caller then builds a preset instead.
 */
export function loadLayout(
  api: DockviewApi,
  layout: DockLayout,
  flights: readonly FlightInfo[],
): boolean {
  if (Object.keys((layout as { panels?: object }).panels ?? {}).length === 0) return false;
  try {
    api.fromJSON(remapLayout(layout as unknown as SerializedDockview, flights));
  } catch (err) {
    console.error('could not load layout:', err);
    api.clear();
    return false;
  }
  fillEmptyTiles(api, flights);
  return true;
}

/** The board as JSON for the daemon to store. */
export function saveLayout(api: DockviewApi): DockLayout {
  return api.toJSON() as unknown as DockLayout;
}

function flightParams(state: GroupviewPanelState): FlightParams | undefined {
  const p = state.params;
  if (state.contentComponent !== FLIGHT || typeof p?.flightId !== 'string') return undefined;
  return { flightId: p.flightId, cwd: typeof p.cwd === 'string' ? p.cwd : '' };
}
