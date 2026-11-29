import {
  bindingFromEvent,
  type DiffSpec,
  type FlightInfo,
  type GitPanelState,
  GLOBAL_ACTIONS,
  HotkeyAction,
  type HoustonState,
  type LayoutsState,
  resolveHotkeys,
  type Settings,
  UpdateStatus,
} from '@fd/shared';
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
  lazy,
  type PointerEvent as ReactPointerEvent,
  Suspense,
  useCallback,
  useContext,
  useEffect,
  useRef,
  useState,
} from 'react';
import { nextFlight } from './attention';
import type { DaemonClient } from './client';
import type { DiffParams } from './DiffPanel';
import {
  applyPreset,
  DIFF,
  EMPTY,
  FLIGHT,
  FLIGHT_MIME,
  type FlightParams,
  fillEmptyTiles,
  openDiff,
  showFlight,
} from './dock';
import { type GitApi, GitPanel } from './GitPanel';
import { HotkeysDialog } from './HotkeysDialog';
import { ListView } from './ListView';
import { flightTitle, initialPreset, PRESETS, type Preset } from './layout';
import { loadLayout, saveLayout } from './restore';
import { SettingsDialog } from './SettingsDialog';
import { STATUS_LABEL, StatusDot } from './StatusDot';
import { Switcher } from './Switcher';
import { useBoard } from './store';
import { Tile } from './Tile';

const ClientContext = createContext<DaemonClient | null>(null);
const GitContext = createContext<GitApi | null>(null);
// True while the list view replaces the tiles: terminals detach, as for any hidden tile.
const TilesHiddenContext = createContext(false);

// Monaco is large, so the diff view loads the first time a diff opens.
const LazyDiffPanel = lazy(() => import('./DiffPanel'));

function DiffTile({ params }: IDockviewPanelProps<DiffParams>) {
  const git = useContext(GitContext);
  if (!git) return null;
  return (
    <Suspense fallback={<p className="git-note">Loading the diff view...</p>}>
      <LazyDiffPanel git={git} params={params} />
    </Suspense>
  );
}

const GIT_PANEL_DEFAULT: GitPanelState = { open: true, width: 360 };

/** The flights the board may place in tiles: all but those in their own pop-out windows. */
function onBoardOnly(list: readonly FlightInfo[]): FlightInfo[] {
  const popped = new Set(useBoard.getState().poppedOut);
  return list.filter((f) => !popped.has(f.id));
}

/** Show a flight: focus its pop-out window if it has one, otherwise show it on the board. */
function revealFlight(
  api: DockviewApi | null,
  flight: FlightInfo,
  target?: Parameters<typeof showFlight>[2],
): void {
  if (useBoard.getState().poppedOut.includes(flight.id)) window.fd.focusPopout(flight.id);
  else if (api) showFlight(api, flight, target);
}

/** Move a flight into its own window; its tile leaves the board. */
function popOut(api: DockviewApi | null, flight: FlightInfo): void {
  const panel = api?.getPanel(flight.id);
  if (api && panel) api.removePanel(panel);
  void window.fd.popout(flight.id, flightTitle(flight.cwd));
}
const GIT_PANEL_MIN = 220;

function FlightPanel({ api, params }: IDockviewPanelProps<FlightParams>) {
  const client = useContext(ClientContext);
  const tilesHidden = useContext(TilesHiddenContext);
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
  if (!client || !visible || tilesHidden) return null;
  return <Tile client={client} flightId={params.flightId} focused={active} />;
}

/** dockview's own tab, with the flight's status dot in front. */
function FlightTab(props: IDockviewPanelHeaderProps) {
  const flightId =
    props.api.component === FLIGHT ? (props.params as Partial<FlightParams>).flightId : undefined;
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

const components = { [FLIGHT]: FlightPanel, [EMPTY]: EmptyPanel, [DIFF]: DiffTile };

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
  git,
  saveSettings,
}: {
  client: DaemonClient;
  saveLayouts: (state: LayoutsState) => void;
  addFlight: () => Promise<FlightInfo | null>;
  resume: Resume;
  git: GitApi;
  saveSettings: (settings: Settings) => void;
}) {
  const flights = useBoard((s) => s.flights);
  const hotkeys = resolveHotkeys(useBoard((s) => s.settings));
  const poppedOut = useBoard((s) => s.poppedOut);

  // Which flights are in pop-out windows: asked once (a reload must not miss open ones), then
  // pushed by Electron main whenever one opens or closes.
  useEffect(() => {
    const set = (ids: unknown) => {
      if (Array.isArray(ids)) {
        useBoard.setState({ poppedOut: ids.filter((id): id is string => typeof id === 'string') });
      }
    };
    void window.fd.getPopouts().then(set);
    return window.fd.onPopouts(set);
  }, []);
  const [hotkeysOpen, setHotkeysOpen] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const update = useBoard((s) => s.update);

  // Version and updates from Electron main: asked once, then pushed on every check.
  useEffect(() => {
    const set = (raw: unknown) => {
      const parsed = UpdateStatus.safeParse(raw);
      if (parsed.success) useBoard.setState({ update: parsed.data });
    };
    void window.fd.getUpdateStatus().then(set);
    return window.fd.onUpdateStatus(set);
  }, []);
  const gitPanel = useBoard((s) => s.layouts.gitPanel ?? GIT_PANEL_DEFAULT);
  // The flight the git panel follows: the focused flight tile, or the flight of a focused diff.
  const [gitFlight, setGitFlight] = useState<string | null>(null);
  const [switcherOpen, setSwitcherOpen] = useState(false);
  const [listView, setListView] = useState(false);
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
    event.api.onDidActivePanelChange(() => {
      setLayoutTick((t) => t + 1);
      const panel = event.api.activePanel;
      const flightId = panel ? (panel.params as Partial<FlightParams> | undefined)?.flightId : null;
      if (flightId) setGitFlight(flightId);
    });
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
  // fill empty tiles, if any; so does a flight whose pop-out window closed.
  // biome-ignore lint/correctness/useExhaustiveDependencies: poppedOut triggers a refill (onBoardOnly reads it from the store)
  useEffect(() => {
    if (!api || flights.length === 0) return;
    if (!built.current) {
      const last = useBoard.getState().layouts.last;
      const board = onBoardOnly(flights);
      if (!last || !loadLayout(api, last, board)) {
        applyPreset(api, initialPreset(board.filter((f) => f.exit === null).length), board);
      }
      built.current = true;
    } else {
      fillEmptyTiles(api, onBoardOnly(flights));
    }
  }, [api, flights, poppedOut]);

  const preset = useCallback(
    (p: Preset) => {
      if (api) applyPreset(api, p, onBoardOnly(useBoard.getState().flights));
    },
    [api],
  );

  // Houston: tell Electron main which flights need the user whenever that set changes.
  const houston = useRef('');
  useEffect(() => {
    const state: HoustonState = {
      blocked: flights
        .filter((f) => f.status === 'needs-you' && !f.muted)
        .map((f) => ({ id: f.id, name: flightTitle(f.cwd), notice: f.notice })),
      active: flights.filter((f) => f.exit === null).length,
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
      if (flight) revealFlight(api, flight);
    });
  }, [api]);

  // Ctrl+Alt+N, a global hotkey in Electron main: jump to the next flight that wants the user.
  useEffect(() => {
    if (!api) return;
    return window.fd.onNextFlight(() => {
      const focused = api.activePanel?.api.component === FLIGHT ? api.activePanel.id : null;
      const next = nextFlight(useBoard.getState().flights, focused);
      if (next) revealFlight(api, next);
    });
  }, [api]);

  const setGitPanel = useCallback(
    (next: GitPanelState) => saveLayouts({ ...useBoard.getState().layouts, gitPanel: next }),
    [saveLayouts],
  );
  const toggleGitPanel = useCallback(() => {
    const current = useBoard.getState().layouts.gitPanel ?? GIT_PANEL_DEFAULT;
    setGitPanel({ ...current, open: !current.open });
  }, [setGitPanel]);

  // In-app hotkeys (the user's bindings), caught before the focused terminal sees the keys. The
  // global ones (next flight, show/hide) are registered by Electron main instead.
  useEffect(() => {
    const actions: Partial<Record<HotkeyAction, () => void>> = {
      switcher: () => setSwitcherOpen(true),
      listView: () => setListView((v) => !v),
      gitPanel: toggleGitPanel,
      quit: () => window.fd.quit(),
      preset1: () => preset(1),
      preset2: () => preset(2),
      preset4: () => preset(4),
      preset8: () => preset(8),
    };
    const onKey = (e: KeyboardEvent) => {
      const { recordingHotkey, settings } = useBoard.getState();
      if (recordingHotkey) return;
      const binding = bindingFromEvent(e);
      if (!binding) return;
      const hotkeys = resolveHotkeys(settings);
      const action = HotkeyAction.options.find(
        (a) => hotkeys[a] === binding && !GLOBAL_ACTIONS.includes(a),
      );
      const run = action && actions[action];
      if (!run) return;
      e.preventDefault();
      e.stopPropagation();
      run();
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [preset, toggleGitPanel]);

  const onOpenDiff = useCallback(
    (flightId: string, spec: DiffSpec, title: string) => {
      if (api) openDiff(api, `${flightId}:${JSON.stringify(spec)}`, title, { flightId, spec });
    },
    [api],
  );

  // Drag the panel's left edge to resize it; the width is saved when the drag ends.
  const [dragWidth, setDragWidth] = useState<number | null>(null);
  const startResize = (e: ReactPointerEvent<HTMLDivElement>) => {
    e.preventDefault();
    const startX = e.clientX;
    const startWidth = gitPanel.width;
    const clamp = (w: number) =>
      Math.round(Math.max(GIT_PANEL_MIN, Math.min(w, window.innerWidth * 0.6)));
    let width = startWidth;
    const move = (ev: PointerEvent) => {
      width = clamp(startWidth + (startX - ev.clientX));
      setDragWidth(width);
    };
    const up = () => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
      setDragWidth(null);
      setGitPanel({ ...gitPanel, width });
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
  };
  const gitFlightInfo = flights.find((f) => f.id === gitFlight) ?? null;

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
    const all = onBoardOnly([
      ...useBoard.getState().flights,
      ...created.filter((f) => !known.has(f.id)),
    ]);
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
    if (api && built.current) revealFlight(api, flight);
  };

  const onDidDrop = useCallback(
    (event: DockviewDidDropEvent) => {
      const native = event.nativeEvent;
      const id =
        native instanceof DragEvent ? native.dataTransfer?.getData(FLIGHT_MIME) : undefined;
      const flight = useBoard.getState().flights.find((f) => f.id === id);
      if (flight) revealFlight(api, flight, { group: event.group, position: event.position });
    },
    [api],
  );

  return (
    <ClientContext.Provider value={client}>
      <GitContext.Provider value={git}>
        <div className="board">
          <aside className="flight-list">
            <div className="toolbar">
              {PRESETS.map((p) => (
                <button
                  key={p}
                  type="button"
                  title={`${p} tile${p === 1 ? '' : 's'} (${hotkeys[`preset${p}`]})`}
                  onClick={() => preset(p)}
                >
                  {p}
                </button>
              ))}
              <button
                type="button"
                className={listView ? 'on' : ''}
                title={`List view (${hotkeys.listView})`}
                aria-pressed={listView}
                onClick={() => setListView((v) => !v)}
              >
                List
              </button>
              <button
                type="button"
                className={gitPanel.open ? 'on' : ''}
                title={`Git panel (${hotkeys.gitPanel})`}
                aria-pressed={gitPanel.open}
                onClick={toggleGitPanel}
              >
                Git
              </button>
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
                <FlightRow key={f.id} flight={f} api={api} client={client} />
              ))}
            </ul>
            <div className="sidebar-footer">
              <button type="button" className="sidebar-link" onClick={() => setSettingsOpen(true)}>
                Settings
              </button>
              {update && <span className="version">v{update.current}</span>}
              {update?.available && (
                <button
                  type="button"
                  className="sidebar-link update-link"
                  onClick={() => setSettingsOpen(true)}
                >
                  Update ready
                </button>
              )}
            </div>
          </aside>
          <div className="main">
            <ResumeBanner onResumeAll={resumeAll} onResume={resumeOne} onDismiss={resume.dismiss} />
            {listView && (
              <ListView
                client={client}
                onOpen={(flight) => {
                  setListView(false);
                  revealFlight(api, flight);
                }}
              />
            )}
            <TilesHiddenContext.Provider value={listView}>
              <DockviewReact
                className={`dock ${listView ? 'dock-hidden' : ''}`}
                theme={themeDark}
                components={components}
                defaultTabComponent={FlightTab}
                watermarkComponent={Watermark}
                onReady={onReady}
                onDidDrop={onDidDrop}
              />
            </TilesHiddenContext.Provider>
          </div>
          {gitPanel.open && (
            <aside
              className="git-panel"
              style={{ width: dragWidth ?? gitPanel.width }}
              aria-label="Git"
            >
              <div
                className={`git-resize ${dragWidth !== null ? 'dragging' : ''}`}
                onPointerDown={startResize}
                // A mouse affordance; the panel's width has no keyboard control yet.
                aria-hidden="true"
              />
              <div className="git-head">
                <span>Git</span>
                <span className="flight">
                  {gitFlightInfo ? flightTitle(gitFlightInfo.cwd) : ''}
                </span>
              </div>
              <div className="git-body">
                <GitPanel flightId={gitFlight} git={git} onOpenDiff={onOpenDiff} />
              </div>
            </aside>
          )}
        </div>
        {settingsOpen && (
          <SettingsDialog
            onClose={() => setSettingsOpen(false)}
            onHotkeys={() => {
              setSettingsOpen(false);
              setHotkeysOpen(true);
            }}
          />
        )}
        {hotkeysOpen && (
          <HotkeysDialog saveSettings={saveSettings} onClose={() => setHotkeysOpen(false)} />
        )}
        {switcherOpen && (
          <Switcher
            onClose={() => setSwitcherOpen(false)}
            onPick={(flight) => revealFlight(api, flight)}
          />
        )}
      </GitContext.Provider>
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
    const flights = onBoardOnly(useBoard.getState().flights);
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

function FlightRow({
  flight,
  api,
  client,
}: {
  flight: FlightInfo;
  api: DockviewApi | null;
  client: DaemonClient;
}) {
  const panel = api?.getPanel(flight.id);
  const popped = useBoard((s) => s.poppedOut.includes(flight.id));
  const state = popped
    ? 'popped out'
    : panel
      ? panel.api.isVisible
        ? 'shown'
        : 'in a tab'
      : 'hidden';
  return (
    <li className={`flight-item ${flight.muted ? 'muted' : ''}`}>
      <button
        type="button"
        className={`flight-row ${state === 'shown' ? 'shown' : ''} row-${flight.status}`}
        draggable
        title={flight.cwd}
        onDragStart={(e) => {
          e.dataTransfer.setData(FLIGHT_MIME, flight.id);
          e.dataTransfer.effectAllowed = 'move';
        }}
        onClick={() => revealFlight(api, flight)}
      >
        <span className="name">
          <StatusDot status={flight.status} />
          {flightTitle(flight.cwd)}
        </span>
        <span className="meta">
          {flight.exit
            ? `${STATUS_LABEL[flight.status]} (code ${flight.exit.exitCode})`
            : `${STATUS_LABEL[flight.status]} · ${state}${flight.muted ? ' · muted' : ''}`}
        </span>
      </button>
      {!flight.exit && (
        <span className="row-actions">
          {!popped && (
            <button
              type="button"
              className="row-action"
              title="Open this flight in its own window"
              onClick={() => popOut(api, flight)}
            >
              Pop out
            </button>
          )}
          <button
            type="button"
            className="row-action"
            aria-pressed={flight.muted}
            title={
              flight.muted
                ? 'Turn Houston alerts back on for this flight'
                : 'No toast or tray alert for this flight'
            }
            onClick={() => client.setMuted(flight.id, !flight.muted)}
          >
            {flight.muted ? 'Unmute' : 'Mute'}
          </button>
        </span>
      )}
    </li>
  );
}
