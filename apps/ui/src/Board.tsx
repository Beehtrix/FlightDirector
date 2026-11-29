import type { FlightInfo, HoustonState, LayoutsState } from '@fd/shared';
import {
  type DockviewApi,
  DockviewDefaultTab,
  type DockviewDidDropEvent,
  type DockviewDndOverlayEvent,
  DockviewReact,
  type DockviewReadyEvent,
  type IDockviewPanelHeaderProps,
  type IDockviewPanelProps,
  themeDark,
} from 'dockview-react';
import {
  createContext,
  type FormEvent,
  useCallback,
  useContext,
  useEffect,
  useRef,
  useState,
} from 'react';
import { nextFlight } from './attention';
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
import { loadLayout, saveLayout } from './restore';
import { STATUS_LABEL, StatusDot } from './StatusDot';
import { useBoard } from './store';
import { Tile } from './Tile';

const ClientContext = createContext<DaemonClient | null>(null);

function FlightPanel({ api, params }: IDockviewPanelProps<FlightParams>) {
  const client = useContext(ClientContext);
  const [visible, setVisible] = useState(api.isVisible);
  const [active, setActive] = useState(api.isActive);

  const status = useBoard((s) => s.flights.find((f) => f.id === params.flightId)?.status);

  useEffect(() => {
    const a = api.onDidVisibilityChange((e) => setVisible(e.isVisible));
    const b = api.onDidActiveChange((e) => setActive(e.isActive));
    return () => {
      a.dispose();
      b.dispose();
    };
  }, [api]);

  // Looking at a done flight marks it seen: when you focus it, or when it finishes while focused
  // and the window has focus. Coming back to the window re-checks.
  useEffect(() => {
    if (!client || !active || !visible || status !== 'done') return;
    const markSeen = () => {
      if (document.hasFocus()) client.seen(params.flightId);
    };
    markSeen();
    window.addEventListener('focus', markSeen);
    return () => window.removeEventListener('focus', markSeen);
  }, [client, active, visible, status, params.flightId]);

  // A tile that is not visible detaches and drops its terminal; the flight keeps running and the
  // tile reattaches from the daemon's snapshot when shown again.
  if (!client || !visible) return null;
  return <Tile client={client} flightId={params.flightId} focused={active} />;
}

/** dockview's own tab, with the flight's status dot in front. */
function FlightTab(props: IDockviewPanelHeaderProps) {
  const flightId = (props.params as Partial<FlightParams>).flightId;
  const status = useBoard((s) => s.flights.find((f) => f.id === flightId)?.status);
  return (
    <div className="fd-tab">
      {status && <StatusDot status={status} />}
      <DockviewDefaultTab {...props} />
    </div>
  );
}

function Watermark() {
  return <p className="empty">No flights yet. Click + Flight to start one in a folder.</p>;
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

const SAVE_LAST_DELAY_MS = 500;

/** Resume calls, bound to the daemon connection by the app. */
export interface Resume {
  one(id: string): Promise<FlightInfo>;
  dismiss(): Promise<void>;
}

export function Board({
  client,
  saveLayouts,
  addFlight,
  resume,
}: {
  client: DaemonClient;
  saveLayouts: (state: LayoutsState) => void;
  addFlight: () => Promise<FlightInfo | null>;
  resume: Resume;
}) {
  const flights = useBoard((s) => s.flights);
  const [addError, setAddError] = useState<string | null>(null);
  const [api, setApi] = useState<DockviewApi | null>(null);
  // Bumped on every dockview layout change, so the flight list re-reads which flights are shown.
  const [, setLayoutTick] = useState(0);
  // The board is saved as "last" only after it was first built, so an empty board at startup
  // never overwrites the layout we are about to restore.
  const built = useRef(false);

  const onReady = useCallback((event: DockviewReadyEvent) => {
    event.api.onUnhandledDragOver(acceptsFlight);
    event.api.onDidLayoutChange(() => setLayoutTick((t) => t + 1));
    event.api.onDidActivePanelChange(() => setLayoutTick((t) => t + 1));
    setApi(event.api);
  }, []);

  // Save the board as the last layout shortly after it stops changing.
  useEffect(() => {
    if (!api) return;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const sub = api.onDidLayoutChange(() => {
      if (!built.current) return;
      clearTimeout(timer);
      timer = setTimeout(() => {
        saveLayouts({ ...useBoard.getState().layouts, last: saveLayout(api) });
      }, SAVE_LAST_DELAY_MS);
    });
    return () => {
      clearTimeout(timer);
      sub.dispose();
    };
  }, [api, saveLayouts]);

  // First flights in: restore the last layout, or build a preset that fits them. Later flights
  // fill empty tiles, if any.
  useEffect(() => {
    if (!api || flights.length === 0) return;
    if (!built.current) {
      const last = useBoard.getState().layouts.last;
      if (!last || !loadLayout(api, last, flights)) {
        applyPreset(api, initialPreset(flights.filter((f) => f.exit === null).length), flights);
      }
      built.current = true;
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

  // Houston: tell Electron main which flights need the user whenever that set changes.
  const houston = useRef('');
  useEffect(() => {
    const state: HoustonState = {
      blocked: flights
        .filter((f) => f.status === 'needs-you')
        .map((f) => ({ id: f.id, name: flightTitle(f.cwd), notice: f.notice })),
    };
    const key = JSON.stringify(state);
    if (key === houston.current) return;
    houston.current = key;
    window.fd.setHouston(state);
  }, [flights]);

  // A clicked Houston toast focuses its flight.
  useEffect(() => {
    if (!api) return;
    return window.fd.onFocusFlight((flightId) => {
      const flight = useBoard.getState().flights.find((f) => f.id === flightId);
      if (flight) showFlight(api, flight);
    });
  }, [api]);

  // Ctrl+Alt+N, a global hotkey in Electron main: jump to the next flight that wants the user.
  useEffect(() => {
    if (!api) return;
    return window.fd.onNextFlight(() => {
      const focused = api.activePanel?.api.component === FLIGHT ? api.activePanel.id : null;
      const next = nextFlight(useBoard.getState().flights, focused);
      if (next) showFlight(api, next);
    });
  }, [api]);

  // Ctrl+Alt+1/2/4/8 and Ctrl+Shift+Q, caught before the focused terminal sees the keys.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      // Ctrl+Shift+Q: Quit (Electron main confirms if any flight is working).
      if (e.ctrlKey && e.shiftKey && !e.altKey && !e.metaKey && e.code === 'KeyQ') {
        e.preventDefault();
        e.stopPropagation();
        window.fd.quit();
        return;
      }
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

  const onAddFlight = async () => {
    setAddError(null);
    try {
      const flight = await addFlight();
      // Before the board is first built, the flight list push builds it with this flight in it.
      if (flight && api && built.current) showFlight(api, flight);
    } catch (err) {
      setAddError(err instanceof Error ? err.message : String(err));
    }
  };

  // Resume all previous flights, then lay the board out again with every one of them, so each
  // goes back to its own tile (layouts match flights by folder). Without this, flights arriving
  // one by one would fill tiles in arrival order.
  const resumeAll = async () => {
    const records = useBoard.getState().resumable;
    const created = await Promise.all(records.map((r) => resume.one(r.id)));
    if (!api) return;
    const known = new Set(useBoard.getState().flights.map((f) => f.id));
    const all = [...useBoard.getState().flights, ...created.filter((f) => !known.has(f.id))];
    const last = useBoard.getState().layouts.last;
    if (!last || !loadLayout(api, last, all)) {
      if (!built.current) applyPreset(api, initialPreset(all.length), all);
      else fillEmptyTiles(api, all);
    }
    built.current = true;
  };

  const resumeOne = async (id: string) => {
    const flight = await resume.one(id);
    // Before the board is first built, the flight list push builds it with this flight in it.
    if (api && built.current) showFlight(api, flight);
  };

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
          <LayoutPicker api={api} saveLayouts={saveLayouts} />
          <div className="add-flight">
            <button type="button" onClick={onAddFlight} title="Start a flight in a folder">
              + Flight
            </button>
            {addError && <p className="error">{addError}</p>}
          </div>
          <ul>
            {flights.map((f) => (
              <FlightRow key={f.id} flight={f} api={api} />
            ))}
          </ul>
        </aside>
        <div className="main">
          <ResumeBanner onResumeAll={resumeAll} onResume={resumeOne} onDismiss={resume.dismiss} />
          <DockviewReact
            className="dock"
            theme={themeDark}
            components={components}
            defaultTabComponent={FlightTab}
            watermarkComponent={Watermark}
            onReady={onReady}
            onDidDrop={onDidDrop}
          />
        </div>
      </div>
    </ClientContext.Provider>
  );
}

/** Previous flights to resume, shown until they are all resumed or dismissed. */
function ResumeBanner({
  onResumeAll,
  onResume,
  onDismiss,
}: {
  onResumeAll: () => Promise<void>;
  onResume: (id: string) => Promise<void>;
  onDismiss: () => Promise<void>;
}) {
  const records = useBoard((s) => s.resumable);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  if (records.length === 0) return null;

  const run = async (action: () => Promise<void>) => {
    setBusy(true);
    setError(null);
    try {
      await action();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };
  const n = records.length;

  return (
    <section className="resume" aria-label="Resume previous flights">
      <div className="resume-head">
        <span>
          {n} flight{n === 1 ? ' was' : 's were'} running when FlightDirector last closed.
        </span>
        <button type="button" className="primary" disabled={busy} onClick={() => run(onResumeAll)}>
          Resume all
        </button>
        <button type="button" disabled={busy} onClick={() => run(onDismiss)}>
          Dismiss
        </button>
      </div>
      <ul>
        {records.map((r) => (
          <li key={r.id} title={r.cwd}>
            <span className="name">{flightTitle(r.cwd)}</span>
            <span className="path">{r.cwd}</span>
            <button type="button" disabled={busy} onClick={() => run(() => onResume(r.id))}>
              Resume
            </button>
          </li>
        ))}
      </ul>
      {error && <p className="error">{error}</p>}
    </section>
  );
}

/** Switch to, save, and delete named layouts. */
function LayoutPicker({
  api,
  saveLayouts,
}: {
  api: DockviewApi | null;
  saveLayouts: (state: LayoutsState) => void;
}) {
  const layouts = useBoard((s) => s.layouts);
  const [selected, setSelected] = useState('');
  const [name, setName] = useState('');

  const choose = (value: string) => {
    setSelected(value);
    const saved = layouts.saved.find((l) => l.name === value);
    if (!api || !saved) return;
    const flights = useBoard.getState().flights;
    if (!loadLayout(api, saved.layout, flights)) {
      applyPreset(api, initialPreset(flights.filter((f) => f.exit === null).length), flights);
    }
  };

  const save = (e: FormEvent) => {
    e.preventDefault();
    const trimmed = name.trim();
    if (!api || !trimmed) return;
    const entry = { name: trimmed, layout: saveLayout(api) };
    const others = layouts.saved.filter((l) => l.name !== trimmed);
    saveLayouts({ ...layouts, saved: [...others, entry] });
    setSelected(trimmed);
    setName('');
  };

  const remove = () => {
    saveLayouts({ ...layouts, saved: layouts.saved.filter((l) => l.name !== selected) });
    setSelected('');
  };

  return (
    <div className="layouts">
      <div className="layouts-row">
        <select
          aria-label="Saved layouts"
          value={selected}
          onChange={(e) => choose(e.target.value)}
        >
          <option value="">Saved layouts</option>
          {layouts.saved.map((l) => (
            <option key={l.name} value={l.name}>
              {l.name}
            </option>
          ))}
        </select>
        <button type="button" disabled={!selected} onClick={remove} title="Delete this layout">
          Delete
        </button>
      </div>
      <form className="layouts-row" onSubmit={save}>
        <input
          aria-label="Layout name"
          placeholder="Layout name"
          maxLength={64}
          value={name}
          onChange={(e) => setName(e.target.value)}
        />
        <button type="submit" disabled={!name.trim()} title="Save the current board">
          Save
        </button>
      </form>
    </div>
  );
}

function FlightRow({ flight, api }: { flight: FlightInfo; api: DockviewApi | null }) {
  const panel = api?.getPanel(flight.id);
  const state = panel ? (panel.api.isVisible ? 'shown' : 'in a tab') : 'hidden';
  return (
    <li>
      <button
        type="button"
        className={`flight-row ${state === 'shown' ? 'shown' : ''} row-${flight.status}`}
        draggable
        title={flight.cwd}
        onDragStart={(e) => {
          e.dataTransfer.setData(FLIGHT_MIME, flight.id);
          e.dataTransfer.effectAllowed = 'move';
        }}
        onClick={() => api && showFlight(api, flight)}
      >
        <span className="name">
          <StatusDot status={flight.status} />
          {flightTitle(flight.cwd)}
        </span>
        <span className="meta">
          {flight.exit
            ? `${STATUS_LABEL[flight.status]} (code ${flight.exit.exitCode})`
            : `${STATUS_LABEL[flight.status]} · ${state}`}
        </span>
      </button>
    </li>
  );
}
