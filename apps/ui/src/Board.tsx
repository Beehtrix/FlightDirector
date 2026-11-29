import type { FlightInfo } from '@fd/shared';
import {
  type DockviewApi,
  type DockviewDidDropEvent,
  type DockviewDndOverlayEvent,
  DockviewReact,
  type DockviewReadyEvent,
  type IDockviewPanelProps,
  themeDark,
} from 'dockview-react';
import { createContext, useCallback, useContext, useEffect, useState } from 'react';
import type { DaemonClient } from './client';
import {
  applyPreset,
  EMPTY,
  FLIGHT,
  FLIGHT_MIME,
  type FlightParams,
  fillEmptyTiles,
  showFlight,
} from './dock';
import { flightTitle, initialPreset, PRESETS, type Preset } from './layout';
import { useBoard } from './store';
import { Tile } from './Tile';

const ClientContext = createContext<DaemonClient | null>(null);

function FlightPanel({ api, params }: IDockviewPanelProps<FlightParams>) {
  const client = useContext(ClientContext);
  const [visible, setVisible] = useState(api.isVisible);
  const [active, setActive] = useState(api.isActive);

  useEffect(() => {
    const a = api.onDidVisibilityChange((e) => setVisible(e.isVisible));
    const b = api.onDidActiveChange((e) => setActive(e.isActive));
    return () => {
      a.dispose();
      b.dispose();
    };
  }, [api]);

  // A tile that is not visible detaches and drops its terminal; the flight keeps running and the
  // tile reattaches from the daemon's snapshot when shown again.
  if (!client || !visible) return null;
  return <Tile client={client} flightId={params.flightId} focused={active} />;
}

function EmptyPanel() {
  return <p className="empty">Empty tile. Pick a flight from the list or drag one here.</p>;
}

const components = { [FLIGHT]: FlightPanel, [EMPTY]: EmptyPanel };

function acceptsFlight(event: DockviewDndOverlayEvent): void {
  if (
    event.nativeEvent instanceof DragEvent &&
    event.nativeEvent.dataTransfer?.types.includes(FLIGHT_MIME)
  ) {
    event.accept();
  }
}

export function Board({ client }: { client: DaemonClient }) {
  const flights = useBoard((s) => s.flights);
  const [api, setApi] = useState<DockviewApi | null>(null);
  // Bumped on every dockview layout change, so the flight list re-reads which flights are shown.
  const [, setLayoutTick] = useState(0);

  const onReady = useCallback((event: DockviewReadyEvent) => {
    event.api.onUnhandledDragOver(acceptsFlight);
    event.api.onDidLayoutChange(() => setLayoutTick((t) => t + 1));
    event.api.onDidActivePanelChange(() => setLayoutTick((t) => t + 1));
    setApi(event.api);
  }, []);

  // First flights in: build a preset that fits them. Later flights fill empty tiles, if any.
  useEffect(() => {
    if (!api || flights.length === 0) return;
    if (api.panels.length === 0) {
      applyPreset(api, initialPreset(flights.filter((f) => f.exit === null).length), flights);
    } else {
      fillEmptyTiles(api, flights);
    }
  }, [api, flights]);

  const preset = useCallback(
    (p: Preset) => {
      if (api) applyPreset(api, p, useBoard.getState().flights);
    },
    [api],
  );

  // Ctrl+Alt+1/2/4/8, caught before the focused terminal sees the keys.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!e.ctrlKey || !e.altKey || e.shiftKey || e.metaKey) return;
      const p = PRESETS.find((n) => e.code === `Digit${n}`);
      if (!p) return;
      e.preventDefault();
      e.stopPropagation();
      preset(p);
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [preset]);

  const onDidDrop = useCallback(
    (event: DockviewDidDropEvent) => {
      const native = event.nativeEvent;
      const id =
        native instanceof DragEvent ? native.dataTransfer?.getData(FLIGHT_MIME) : undefined;
      const flight = useBoard.getState().flights.find((f) => f.id === id);
      if (api && flight) showFlight(api, flight, { group: event.group, position: event.position });
    },
    [api],
  );

  return (
    <ClientContext.Provider value={client}>
      <div className="board">
        <aside className="flight-list">
          <div className="toolbar">
            {PRESETS.map((p) => (
              <button
                key={p}
                type="button"
                title={`${p} tile${p === 1 ? '' : 's'} (Ctrl+Alt+${p})`}
                onClick={() => preset(p)}
              >
                {p}
              </button>
            ))}
          </div>
          <ul>
            {flights.map((f) => (
              <FlightRow key={f.id} flight={f} api={api} />
            ))}
          </ul>
        </aside>
        <DockviewReact
          className="dock"
          theme={themeDark}
          components={components}
          onReady={onReady}
          onDidDrop={onDidDrop}
        />
      </div>
    </ClientContext.Provider>
  );
}

function FlightRow({ flight, api }: { flight: FlightInfo; api: DockviewApi | null }) {
  const panel = api?.getPanel(flight.id);
  const state = panel ? (panel.api.isVisible ? 'shown' : 'in a tab') : 'hidden';
  return (
    <li>
      <button
        type="button"
        className={`flight-row ${state === 'shown' ? 'shown' : ''}`}
        draggable
        title={flight.cwd}
        onDragStart={(e) => {
          e.dataTransfer.setData(FLIGHT_MIME, flight.id);
          e.dataTransfer.effectAllowed = 'move';
        }}
        onClick={() => api && showFlight(api, flight)}
      >
        <span className="name">{flightTitle(flight.cwd)}</span>
        <span className="meta">{flight.exit ? `exited (${flight.exit.exitCode})` : state}</span>
      </button>
    </li>
  );
}
