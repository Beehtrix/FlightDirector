import {
  constellationOverlaps,
  type DiffSpec,
  errorText,
  type FlightInfo,
  type GitPanelState,
  HOTKEY_LABELS,
  type HotkeyAction,
  type LayoutsState,
  type MissionPlan,
  resolveHotkeys,
  type Settings,
  type SidebarState,
} from '@fd/shared';
import {
  type DockviewApi,
  type DockviewDidDropEvent,
  type DockviewGroupPanel,
  DockviewReact,
  type DockviewReadyEvent,
  themeDark,
} from 'dockview-react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import markUrl from '../../../docs/brand/mark.svg';
import { BulkBar } from './BulkBar';
import {
  BoardHiddenContext,
  ClientContext,
  GitContext,
  MissionContext,
  OpenFileContext,
  PromptContext,
  StartContext,
  TilesCoveredContext,
} from './boardContext';
import {
  useBoardHidden,
  useFlightJumps,
  useHoustonSync,
  useInAppHotkeys,
  usePopoutSync,
  useUnsavedSync,
  useUpdateStatusSync,
} from './boardHooks';
import { ConstellationHead } from './ConstellationHead';
import type { DaemonClient } from './client';
import type { Command } from './commands';
import {
  conflictNote,
  mergeLog,
  missionCollapsed,
  missionFlightsToClose,
  missionOver,
  overlapNote,
  overlapsBesideConflicts,
  pastMissions,
  toggleMissionCollapsed,
} from './constellation';
import type { FlightActions, LaunchApi } from './daemon';
import { daemonErrorNotice } from './daemonError';
import {
  applyPreset,
  FLIGHT_MIME,
  type FlightParams,
  fillEmptyTiles,
  flightPanels,
  openDiff,
  openFile,
  openMission,
  openReview,
  placeFlight,
  removeFlightPanels,
  replaceFlightPanel,
  showFlight,
  showInEmptyTiles,
  sideTile,
} from './dock';
import { waitingInTile } from './expiredCards';
import { FlightListHead, useHeldBuckets } from './FlightListHead';
import { FlightRow } from './FlightRow';
import {
  arrangeFlights,
  ENDED_ROW,
  type FlightBucket,
  flightRowKey,
  isFiltered,
  type ListChoice,
  listRows,
  missionOfRow,
  missionRowKey,
} from './flightList';
import { listOrder, movedOrder, replacedInOrder } from './flightOrder';
import type { GitApi } from './GitPanel';
import { HelpDialog, type HelpTopic } from './HelpDialog';
import { InlineConfirm } from './InlineConfirm';
import { LaunchDialog } from './LaunchDialog';
import { LayoutPicker } from './LayoutPicker';
import { ListFoot } from './ListFoot';
import { ListView } from './ListView';
import {
  flightLabel,
  type GridNode,
  initialPreset,
  PRESETS,
  type Preset,
  presetOfGrid,
  sidebarWidth,
  unplaced,
} from './layout';
import { useListKeys } from './listKeys';
import { useListReorder } from './listReorder';
import { MissionHistory } from './MissionHistory';
import type { MissionActions } from './MissionPanel';
import { NewFlightIcon } from './NewFlightIcon';
import { PermissionCards } from './PermissionCards';
import { acceptsFlight, components, FlightTab, TileStatus, Watermark } from './panels';
import { clearExitedTitle, closeFailed, closeHidden, closeSent, closeUndone } from './pendingClose';
import { RecentFolders } from './RecentFolders';
import { ResumeBanner } from './ResumeBanner';
import { restoreBoard, saveLayout } from './restore';
import { onBoardOnly, revealFlight } from './reveal';
import { type FlightActionId, finished, flightActionGroups } from './rowActions';
import { SavedLaunches } from './SavedLaunches';
import { SettingsDialog, type SettingsPage } from './SettingsDialog';
import { FlightRail, SIDEBAR_DEFAULT, SidebarResize } from './Sidebar';
import { SidebarScroll } from './SidebarScroll';
import { SIDE_PANEL_DEFAULT, SidePanel, useWindowWidth } from './SidePanel';
import { SignInStatus } from './SignInStatus';
import { Switcher } from './Switcher';
import { type BulkId, clearFinishedConfirm, rowFlights } from './selection';
import { confirmUnsaved, useBoard } from './store';
import { TilePicker } from './TilePicker';
import { useSelection } from './useSelection';
import { removeWorktreeAsked } from './worktreeRemoval';

const SAVE_LAST_DELAY_MS = 500;

/** dockview's dark theme with gaps between tiles, matching --tile-gap in styles.css. */
const TILE_THEME = { ...themeDark, gap: 6 };

/** Resume calls, bound to the daemon connection by the app. */
export interface Resume {
  one(id: string): Promise<FlightInfo>;
  dismiss(): Promise<void>;
  dismissOne(id: string): Promise<void>;
}

export function Board({
  client,
  saveLayouts,
  addFlight,
  launches,
  actions,
  resume,
  git,
  saveSettings,
  onReconnect,
}: {
  client: DaemonClient;
  saveLayouts: (state: LayoutsState) => void;
  addFlight: () => Promise<FlightInfo | null>;
  launches: LaunchApi;
  actions: FlightActions;
  resume: Resume;
  git: GitApi;
  saveSettings: (settings: Settings) => Promise<void>;
  /** Connect to the daemon again and build the board from what it has now. */
  onReconnect: () => void;
}) {
  const flights = useBoard((s) => s.flights);
  const hotkeys = resolveHotkeys(useBoard((s) => s.settings));
  const poppedOut = useBoard((s) => s.poppedOut);
  const resumeUnsaved = useBoard((s) => s.resumeUnsaved);
  const layoutsUnsaved = useBoard((s) => s.layoutsUnsaved);
  const disconnected = useBoard((s) => s.disconnected);
  const daemonError = useBoard((s) => s.daemonError);
  const update = useBoard((s) => s.update);
  const gitPanel = useBoard((s) => s.layouts.gitPanel ?? SIDE_PANEL_DEFAULT);
  const recentOpen = useBoard((s) => s.layouts.recentOpen ?? true);
  const savedLaunchesOpen = useBoard((s) => s.layouts.savedLaunchesOpen ?? true);
  const missionHistoryOpen = useBoard((s) => s.layouts.missionHistoryOpen ?? false);
  const sidebar = useBoard((s) => s.layouts.sidebar ?? SIDEBAR_DEFAULT);
  const missions = useBoard((s) => s.missions);
  const permissions = useBoard((s) => s.permissions);
  const expiredPermissions = useBoard((s) => s.expiredPermissions);
  const inTile = waitingInTile(expiredPermissions, flights);
  const missionsCollapsed = useBoard((s) => s.layouts.missionsCollapsed);
  // The flight list's sort is remembered; its filters last until they are cleared (#203).
  const flightSort = useBoard((s) => s.layouts.flightSort ?? 'start');
  const endedOpen = useBoard((s) => s.layouts.endedOpen ?? true);
  const [statusFilter, setStatusFilter] = useState<FlightBucket | null>(null);
  const [flightQuery, setFlightQuery] = useState('');
  const [pointerInList, setPointerInList] = useState(false);
  const listChoice: ListChoice = { sort: flightSort, query: flightQuery, status: statusFilter };
  const listFiltered = isFiltered(listChoice);
  // The order the rows were dragged into, used while the list is sorted by start (#208).
  const flightOrder = useBoard((s) => s.layouts.flightOrder);
  const listing = arrangeFlights(
    flights,
    listChoice,
    useHeldBuckets(flights, pointerInList, `${flightSort}\n${statusFilter}\n${flightQuery}`),
    flightOrder,
    new Set(missions.filter((m) => m.phase === 'approval').map((m) => m.id)),
  );
  const reorder = useListReorder(listing, flightSort === 'start', (flightId, place) => {
    const state = useBoard.getState();
    saveLayouts({
      ...state.layouts,
      flightOrder: movedOrder(state.flights, state.layouts.flightOrder, flightId, place),
    });
  });
  // Whether a constellation is a mission, and if so whether its group shows. A filter shows the
  // flights it matches, in a collapsed mission too.
  const missionGroup = (constellationId: string) => {
    const mission = missions.find((m) => m.id === constellationId);
    if (!mission) return null;
    return !listFiltered && missionCollapsed(missionsCollapsed, mission) ? 'collapsed' : 'open';
  };
  // The list's keys (#205): arrows between rows, one tab stop, Left and Right on a heading.
  const rows = listRows(listing, { mission: missionGroup, endedOpen, filtered: listFiltered });
  const listKeys = useListKeys(rows, (key) => {
    const missionId = missionOfRow(key);
    if (missionId !== null) toggleMission(missionId);
    else if (key === ENDED_ROW) {
      saveLayouts({ ...useBoard.getState().layouts, endedOpen: !endedOpen });
    }
  });
  // The flights selected to act on together (#206): only ever rows that show.
  const selection = useSelection(rowFlights(rows));
  const chosen = selection.ids.flatMap((id) => flights.find((f) => f.id === id) ?? []);
  const clearSelection = () => {
    // Cleared from its bar, which then goes: focus moves to the list.
    const fromBar = document.activeElement?.closest('.bulk-bar') != null;
    selection.clear();
    if (fromBar) listKeys.focus();
  };
  // The saved width may come from a wider window; what shows is the width that fits this one.
  const sidebarFitted = sidebarWidth(sidebar.width, useWindowWidth());
  // The width a drag of the sidebar's edge is at, until it ends and is saved.
  const [sidebarDrag, setSidebarDrag] = useState<number | null>(null);

  const [api, setApi] = useState<DockviewApi | null>(null);
  // Settings, open on a page (the palette's Change hotkeys opens it on Hotkeys), or closed.
  const [settingsOpen, setSettingsOpen] = useState<SettingsPage | null>(null);
  // The guide, and the topic it opens at.
  const [help, setHelp] = useState<{ topic?: HelpTopic } | null>(null);
  const helpKey = useBoard((s) => resolveHotkeys(s.settings).help);
  const [launchOpen, setLaunchOpen] = useState(false);
  // Which tab Launch opens on: Mission from the Mission button or hotkey (#244).
  const [launchKind, setLaunchKind] = useState<'flights' | 'mission'>('flights');
  const openLaunch = (kind: 'flights' | 'mission') => {
    setLaunchKind(kind);
    setLaunchOpen(true);
  };
  // A folder to fill in when Launch opens from a Recent row.
  const [launchFolder, setLaunchFolder] = useState<string | null>(null);
  const [switcherOpen, setSwitcherOpen] = useState(false);
  const [listView, setListView] = useState(false);
  // Show in tile...: the flight waiting for the user to pick its tile (#260).
  const [placing, setPlacing] = useState<FlightInfo | null>(null);
  const startPlacing = (flight: FlightInfo) => {
    setListView(false);
    setPlacing(flight);
  };
  const boardHidden = useBoardHidden();
  const [addError, setAddError] = useState<string | null>(null);
  // The Undo line after a Close, and what a row's action could not do (ListFoot, #207).
  const undo = useBoard((s) => s.undo);
  const [listError, setListError] = useState<string | null>(null);
  // The flight the git panel follows: the focused flight tile, or the flight of a focused diff.
  const [gitFlight, setGitFlight] = useState<string | null>(null);
  // The flight the side panel is pinned to, if any: it stops following focus (#261).
  const [pinnedFlight, setPinnedFlight] = useState<string | null>(null);
  // A pinned flight that has since been closed lets the panel follow focus again.
  const pinned = pinnedFlight !== null && flights.some((f) => f.id === pinnedFlight);
  // Bumped on every dockview layout change, so the flight list re-reads which flights are shown.
  const [, setLayoutTick] = useState(0);
  // The board is saved as "last" only after it was first built, so an empty board at startup
  // never overwrites the layout we are about to restore.
  const built = useRef(false);

  usePopoutSync();
  useUpdateStatusSync();
  useHoustonSync(flights);
  useUnsavedSync();
  useFlightJumps(api);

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

  // First flights in: restore the last layout, or build a preset that fits them. Flights that
  // arrive later fill empty tiles, if any (a mission member the Director started, a flight
  // started elsewhere); so does a flight whose pop-out window closed. A flight the board has
  // already seen is left where the user has it, hidden or shown.
  const placed = useRef<ReadonlySet<string>>(new Set());
  // biome-ignore lint/correctness/useExhaustiveDependencies: poppedOut triggers a refill (onBoardOnly reads it from the store)
  useEffect(() => {
    if (!api || flights.length === 0) return;
    const onBoard = onBoardOnly(flights);
    if (!built.current) {
      restoreBoard(api, onBoard, useBoard.getState().layouts.last, false);
      built.current = true;
    } else {
      fillEmptyTiles(api, unplaced(onBoard, placed.current));
    }
    placed.current = new Set(onBoard.map((f) => f.id));
  }, [api, flights, poppedOut]);

  // A preset shows tiles, so it leaves the list view (#253).
  const preset = (p: Preset) => {
    if (!api || !confirmUnsaved('Change the layout')) return;
    applyPreset(api, p, onBoardOnly(useBoard.getState().flights));
    setListView(false);
  };
  // The preset the board is laid out as now, marked in the Layout control; none for a custom one.
  // A mission view's column and the editor tile are not part of it (#256, #258).
  const grid = api?.toJSON().grid;
  const currentPreset = grid
    ? presetOfGrid(grid.root as unknown as GridNode, String(grid.orientation), sideTile)
    : null;

  const setGitPanel = (next: GitPanelState) =>
    saveLayouts({ ...useBoard.getState().layouts, gitPanel: next });
  /** Show or hide the right panel, on whichever view it was on. */
  // With no flight there is nothing to show, so the panel stays out of the way (#254) while its
  // saved state is kept for when there is one.
  const panelShown = (current: GitPanelState) =>
    current.open && useBoard.getState().flights.length > 0;
  const togglePanel = () => {
    const current = useBoard.getState().layouts.gitPanel ?? SIDE_PANEL_DEFAULT;
    setGitPanel({ ...current, open: !panelShown(current) });
  };
  /** Show the panel on `view`, or hide it if it is already showing that view. */
  const showView = (view: 'files' | 'git') => {
    const current = useBoard.getState().layouts.gitPanel ?? SIDE_PANEL_DEFAULT;
    const showing = panelShown(current) && (current.view ?? 'git') === view;
    setGitPanel({ ...current, open: !showing, view });
  };
  const panelView = gitPanel.view ?? 'git';
  const sidePanelShown = gitPanel.open && flights.length > 0;

  const setSidebar = (next: SidebarState) =>
    saveLayouts({ ...useBoard.getState().layouts, sidebar: next });
  // A click on the collapse or show button moves focus to the button that takes its place; the
  // hotkey leaves focus where it is (a terminal, usually).
  const refocusSidebarToggle = useRef(false);
  const toggleSidebar = (refocus = false) => {
    const current = useBoard.getState().layouts.sidebar ?? SIDEBAR_DEFAULT;
    refocusSidebarToggle.current = refocus;
    setSidebar({ ...current, collapsed: !current.collapsed });
  };
  const sidebarToggleRef = (el: HTMLButtonElement | null) => {
    if (!el || el.closest('[hidden]') || !refocusSidebarToggle.current) return;
    refocusSidebarToggle.current = false;
    el.focus();
  };
  // The flight list hotkey: focus goes to the list's row, once the list shows if it was a rail.
  const focusListPending = useRef(false);
  const focusFlightList = () => {
    if (!(useBoard.getState().layouts.sidebar ?? SIDEBAR_DEFAULT).collapsed) {
      listKeys.focus();
      return;
    }
    focusListPending.current = true;
    toggleSidebar();
  };
  useEffect(() => {
    if (!focusListPending.current || sidebar.collapsed) return;
    focusListPending.current = false;
    listKeys.focus();
  });

  // Every in-app hotkey's action, for its key and for the command palette (#251).
  const appActions: Partial<Record<HotkeyAction, () => void>> = {
    switcher: () => setSwitcherOpen(true),
    listView: () => setListView((v) => !v),
    launch: () => openLaunch('flights'),
    mission: () => openLaunch('mission'),
    help: () => setHelp({}),
    gitPanel: togglePanel,
    filesPanel: () => showView('files'),
    sidebar: () => toggleSidebar(),
    flightList: focusFlightList,
    // The closes waiting on Undo are sent only once the quit is confirmed (onFlushCloses).
    quit: () => window.fd.quit(),
    preset1: () => preset(1),
    preset2: () => preset(2),
    preset4: () => preset(4),
    preset8: () => preset(8),
  };
  useInAppHotkeys(appActions, launchOpen || settingsOpen !== null || switcherOpen || help !== null);

  const onOpenDiff = useCallback(
    (flightId: string, spec: DiffSpec, title: string) => {
      if (api) openDiff(api, `${flightId}:${JSON.stringify(spec)}`, title, { flightId, spec });
    },
    [api],
  );

  const onOpenFile = useCallback(
    (flightId: string, path: string, name: string) => {
      if (api) openFile(api, `${flightId}:${path}`, name, { flightId, path });
    },
    [api],
  );

  const onAddFlight = async () => {
    setAddError(null);
    try {
      const flight = await addFlight();
      if (flight) onFlightStarted(flight);
    } catch (err) {
      setAddError(errorText(err));
    }
  };

  const onFlightStarted = (flight: FlightInfo) => {
    // Before the board is first built, the flight list push builds it with this flight in it.
    if (api && built.current) showFlight(api, flight);
  };

  // A launch lays the board out with just its flights, in the smallest preset that fits them.
  // Other flights stay in the list.
  const onLaunched = (started: FlightInfo[]) => {
    setListView(false);
    if (!api || started.length === 0) return;
    // Declining keeps the board as it is; the new flights still fill any empty tiles.
    if (!confirmUnsaved('Change the layout')) {
      fillEmptyTiles(api, onBoardOnly(started));
      return;
    }
    // applyPreset clears the board itself, keeping any mission view open.
    applyPreset(api, initialPreset(started.length), started);
    built.current = true;
  };

  // Approving a mission's plan makes room on the board for the Director and its crew; each member
  // takes an empty tile as it starts (the effect above).
  const approvePlan = async (missionId: string, plan: MissionPlan) => {
    await actions.approvePlan(missionId, plan);
    const state = useBoard.getState();
    const mission = state.missions.find((m) => m.id === missionId);
    const director = state.flights.find((f) => f.id === mission?.directorId);
    if (!api || !mission?.plan || !director || !confirmUnsaved('Change the layout')) return;
    applyPreset(api, initialPreset(1 + mission.plan.members.length), [director]);
    built.current = true;
  };

  // The mission view's actions (step 5). One stable object, reading the latest handlers, so a
  // mission tile does not read its log again on every render.
  const latestMission = useRef({ approvePlan, api, resume: (_: FlightInfo) => {} });
  const missionActions = useMemo<MissionActions>(
    () => ({
      loadLog: async (id) => {
        // Lines written while the log is being read are kept from now on, then merged in.
        useBoard.setState((s) => ({
          missionLogs: { ...s.missionLogs, [id]: s.missionLogs[id] ?? [] },
        }));
        const entries = await launches.missionLog(id);
        useBoard.setState((s) => ({
          missionLogs: { ...s.missionLogs, [id]: mergeLog(entries, s.missionLogs[id]) },
        }));
      },
      approvePlan: (id, plan) => latestMission.current.approvePlan(id, plan),
      changePlan: (id, text) => actions.changePlan(id, text),
      answerPermission: (id, cardId, answer) => actions.answerPermission(id, cardId, answer),
      showFlight: (flightId) => {
        const flight = useBoard.getState().flights.find((f) => f.id === flightId);
        if (flight) revealFlight(latestMission.current.api, flight);
      },
      abandon: (id) => actions.abandonMission(id),
      resumeFlight: (flight) => latestMission.current.resume(flight),
    }),
    [actions, launches],
  );
  const openMissionView = (id: string, name: string) => {
    if (api) openMission(api, id, name);
  };
  // A plan that is ready is reviewed in the mission view, which opens by itself once per plan,
  // without taking the keyboard from what the user is in (#255).
  const shownPlans = useRef(new Set<string>());
  useEffect(() => {
    if (!api) return;
    for (const m of missions) {
      if (m.phase !== 'approval') shownPlans.current.delete(m.id);
      else if (!shownPlans.current.has(m.id)) {
        shownPlans.current.add(m.id);
        openMission(api, m.id, m.name, { inactive: true });
      }
    }
  }, [api, missions]);

  // What a row's action could not do is said at the foot of the flight list, until dismissed.
  const failed = (what: string) => (err: unknown) =>
    setListError(`Could not ${what}: ${errorText(err)}`);

  // The row has asked already (FlightRow, #207); only uncommitted changes ask again, in a dialog.
  const onRemoveWorktree = (flight: FlightInfo) => {
    const wt = flight.worktree;
    if (!wt) return;
    removeWorktreeAsked(wt, (force) => launches.removeWorktree(flight.id, force)).catch(
      failed('remove the worktree'),
    );
  };

  // Stop ends Claude mid-turn if it is working, so the row asks first. The flight stays resumable.
  const onStop = (flight: FlightInfo) => {
    actions.stop(flight.id).catch(failed('stop the flight'));
  };

  // Resume an exited flight in place: the new flight takes the old one's tile.
  // Flights with a Resume or Start again request on its way, so a second click starts nothing.
  const replacing = useRef(new Set<string>());
  const replaceExited = (
    flight: FlightInfo,
    start: (id: string) => Promise<FlightInfo>,
    what: string,
  ) => {
    if (replacing.current.has(flight.id)) return;
    replacing.current.add(flight.id);
    start(flight.id)
      .then((next) => {
        if (api) replaceFlightPanel(api, flight.id, next);
        // The new flight keeps the place the old one was dragged to in the list.
        const { layouts } = useBoard.getState();
        const flightOrder = replacedInOrder(layouts.flightOrder, flight.id, next.id);
        if (flightOrder) saveLayouts({ ...layouts, flightOrder });
      }, failed(what))
      .finally(() => replacing.current.delete(flight.id));
  };
  const onResumeExited = (flight: FlightInfo) =>
    replaceExited(flight, actions.resume, 'resume the flight');
  latestMission.current = { approvePlan, api, resume: onResumeExited };
  // Start an exited flight with no conversation again in place, as resume does.
  const onRestartExited = (flight: FlightInfo) =>
    replaceExited(flight, actions.restart, 'start the flight again');

  // Sign in to Claude Code (docs/SPEC.md, Signing in): its own sign-in runs in a tile, from the
  // sidebar foot, Settings, the empty board, or a row whose turn failed for want of one.
  useEffect(() => {
    useBoard.setState({
      openSignIn: () => {
        actions.signIn().then(
          (flight) => revealFlight(latestMission.current.api, flight),
          (err: unknown) => setListError(`Could not open the sign-in: ${errorText(err)}`),
        );
      },
    });
  }, [actions]);

  // Close with Undo (pendingClose.ts, #207). Closing forgets a flight in the daemon for good, so
  // the close is not sent at once: the flights leave the list and the tiles now, and the daemon
  // is told when the time for Undo is over, when another close takes its place, or when the page
  // goes (a reload, a reconnect, Quit). Undo shows them again; nothing is started again.
  // Resolves once the daemon has answered every close it sent.
  const flushClose = useCallback(async () => {
    const waiting = useBoard.getState().undo;
    if (!waiting) return;
    useBoard.setState(closeSent);
    await Promise.all(
      waiting.ids.map((id) =>
        actions.close(id).catch((err: unknown) => {
          useBoard.setState((s) => closeFailed(s, id));
          setListError(`Could not close a flight: ${errorText(err)}`);
        }),
      ),
    );
  }, [actions]);
  useEffect(() => {
    const onPageHide = () => void flushClose();
    window.addEventListener('pagehide', onPageHide);
    // Quit, from anywhere (the tray too), waits for these before it stops the daemon.
    const stopFlushing = window.fd.onFlushCloses(flushClose);
    return () => {
      window.removeEventListener('pagehide', onPageHide);
      stopFlushing();
      void flushClose();
    };
  }, [flushClose]);
  // The tiles the flights that wait on Undo were in, to put them back.
  const closedTiles = useRef(new Map<string, DockviewGroupPanel>());
  const closeFlights = (closing: FlightInfo[]) => {
    if (closing.length === 0) return;
    flushClose();
    // Closed from the list (Delete on its row), focus stays in the list: taking the flight's tile
    // away moves focus to the tile that shows next.
    const fromList = listKeys.list.current?.contains(document.activeElement) ?? false;
    closedTiles.current = new Map();
    for (const f of closing) {
      const panel = api?.getPanel(f.id);
      if (panel) closedTiles.current.set(f.id, panel.group);
      if (api) removeFlightPanels(api, f.id);
    }
    useBoard.setState((s) =>
      closeHidden(
        s,
        closing,
        s.missions.filter(missionOver).map((m) => m.id),
      ),
    );
    if (fromList) listKeys.focus();
  };
  const undoClose = () => {
    // Undone from the list (Ctrl+Z), focus stays in the list: a tile put back would take it.
    const fromList = listKeys.list.current?.contains(document.activeElement) ?? false;
    useBoard.setState(closeUndone);
    if (!api) return;
    for (const [id, group] of closedTiles.current) {
      const flight = useBoard.getState().flights.find((f) => f.id === id);
      if (!flight) continue;
      showFlight(
        api,
        flight,
        api.groups.includes(group) ? { group, position: 'center' } : undefined,
      );
    }
    closedTiles.current = new Map();
    // After the tile has drawn: an active flight tile takes the keyboard as it appears.
    if (fromList) requestAnimationFrame(() => listKeys.focus());
  };

  // Closing takes the flight's file tabs with it, so ask first if any has unsaved edits: those
  // would be lost, so that question stays a dialog.
  const confirmCloseTabs = (closing: FlightInfo[]) =>
    !api ||
    confirmUnsaved(
      'Close',
      closing.flatMap((f) => flightPanels(api, f.id).map((p) => p.id)),
    );

  // Closing forgets the flight. A worktree stays on disk, which the Undo line says.
  const closeAll = (closing: FlightInfo[]) => {
    if (confirmCloseTabs(closing)) closeFlights(closing);
  };
  const onCloseFlight = (flight: FlightInfo) => closeAll([flight]);

  // Stop and close (#247): the flights are stopped now and closed together, with one Undo, once
  // every one of them has exited. A flight whose stop failed, or that is gone, leaves its batch.
  const closeOnExit = useRef<Set<string>[]>([]);
  const stopAndClose = (targets: readonly FlightInfo[]) => {
    const batch = new Set(targets.map((f) => f.id));
    closeOnExit.current.push(batch);
    for (const f of targets) {
      actions.stop(f.id).catch((err: unknown) => {
        batch.delete(f.id);
        failed(`stop ${flightLabel(f)}`)(err);
      });
    }
  };
  const onStopClose = (flight: FlightInfo) => stopAndClose([flight]);
  // biome-ignore lint/correctness/useExhaustiveDependencies: closeAll reads the latest board itself
  useEffect(() => {
    const byId = new Map(flights.map((f) => [f.id, f]));
    for (const batch of closeOnExit.current) {
      for (const id of batch) if (!byId.has(id)) batch.delete(id);
      const ended = [...batch].flatMap((id) => byId.get(id) ?? []);
      if (ended.some((f) => f.exit === null)) continue;
      batch.clear();
      closeAll(ended);
    }
    closeOnExit.current = closeOnExit.current.filter((b) => b.size > 0);
  }, [flights]);
  // Clear finished: every done or idle flight in no mission, stopped and closed after one question.
  const finishedFlights = flights.filter((f) => finished(f) && !f.constellation);
  const [askingFinished, setAskingFinished] = useState(false);

  const exited = flights.filter((f) => f.exit !== null);
  // Files two members of one constellation both edited (docs/SPEC.md, Constellation, step 2).
  const overlaps = constellationOverlaps(flights);
  const nameOf = (id: string) => {
    const f = flights.find((x) => x.id === id);
    return f ? flightLabel(f) : id;
  };
  const flightRow = (f: FlightInfo) => (
    <FlightRow
      key={f.id}
      flight={f}
      api={api}
      client={client}
      onRemoveWorktree={onRemoveWorktree}
      onStop={onStop}
      onStopClose={onStopClose}
      onPlace={startPlacing}
      onResume={onResumeExited}
      onRestart={onRestartExited}
      onClose={onCloseFlight}
      rowKey={flightRowKey(f.id)}
      selected={selection.has(f.id)}
      onSelect={(flight, how) => selection.select(flight.id, how)}
      onDrag={reorder.onDrag}
      dropLine={reorder.lineOn(f.id)}
      tabStop={listKeys.tabStop === flightRowKey(f.id)}
      overlap={overlapNote(overlapsBesideConflicts(overlaps.get(f.id), f), nameOf)}
      conflict={conflictNote(f, nameOf)}
    />
  );
  // Close several exited flights at once, with one Undo for all of them.
  const clearExited = () => closeAll(exited);

  // The command palette (">" in the switcher, #251): the app's hotkey actions with their keys, a
  // few more, and each listed flight's own actions, which run on its row so they ask the same.
  const runOnRow = (flight: FlightInfo, action: FlightActionId) => {
    if (sidebar.collapsed) toggleSidebar();
    useBoard.setState({ rowRequest: { flightId: flight.id, action } });
  };
  const PALETTE: readonly HotkeyAction[] = [
    'launch',
    'mission',
    'preset1',
    'preset2',
    'preset4',
    'preset8',
    'listView',
    'gitPanel',
    'filesPanel',
    'sidebar',
    'flightList',
    'help',
    'quit',
  ];
  const commands: Command[] = [
    ...PALETTE.flatMap((id) => {
      const run = appActions[id];
      return run ? [{ id: `app:${id}`, label: HOTKEY_LABELS[id], hotkey: hotkeys[id], run }] : [];
    }),
    { id: 'app:settings', label: 'Settings', run: () => setSettingsOpen('notifications') },
    { id: 'app:hotkeys', label: 'Change hotkeys', run: () => setSettingsOpen('hotkeys') },
    ...(finishedFlights.length > 0
      ? [
          {
            id: 'app:clearFinished',
            label: `Clear finished (${finishedFlights.length})`,
            run: () => setAskingFinished(true),
          },
        ]
      : []),
    ...(exited.length > 0
      ? [{ id: 'app:clearExited', label: `Clear exited (${exited.length})`, run: clearExited }]
      : []),
    ...rowFlights(rows).flatMap((id) => {
      const flight = flights.find((f) => f.id === id);
      if (!flight) return [];
      const inMission = missions.some((m) => m.id === flight.constellation?.id);
      const popped = poppedOut.includes(flight.id);
      return flightActionGroups(flight, { popped, inMission })
        .flat()
        .map((a) => ({
          id: `flight:${flight.id}:${a.id}`,
          label: `${a.label.replace(/\.\.\.$/, '')}: ${flightLabel(flight)}`,
          run: () => runOnRow(flight, a.id),
        }));
    }),
  ];
  // The selection bar's actions, each for the selected flights it is valid for.
  const runBulk = (id: Exclude<BulkId, 'prompt'>, targets: FlightInfo[]) => {
    if (id === 'stop') {
      for (const f of targets) actions.stop(f.id).catch(failed(`stop ${flightLabel(f)}`));
    } else if (id === 'stopClose') {
      stopAndClose(targets);
    } else if (id === 'close') {
      closeAll(targets);
      // Its button goes with the flights, and the bar may too: focus moves to the list.
      listKeys.focus();
    } else if (id === 'mute' || id === 'unmute') {
      for (const f of targets) client.setMuted(f.id, id === 'mute');
    } else if (api && confirmUnsaved('Change the layout')) {
      // Show: the board is laid out with just these flights, as a launch lays out its own. A
      // preset places live flights only, so the ended ones take the tiles it left empty.
      setListView(false);
      applyPreset(api, initialPreset(targets.length), targets);
      showInEmptyTiles(api, targets);
      built.current = true;
    }
  };
  // Close mission: an ended mission's exited flights leave the list; its log stays.
  const closeMission = (missionId: string) =>
    closeAll(missionFlightsToClose(missionId, useBoard.getState().flights));
  const toggleMission = (missionId: string) => {
    const state = useBoard.getState();
    const mission = state.missions.find((m) => m.id === missionId);
    if (!mission) return;
    saveLayouts({
      ...state.layouts,
      missionsCollapsed: toggleMissionCollapsed(
        state.layouts.missionsCollapsed,
        mission,
        state.missionsKnown ? state.missions.map((m) => m.id) : null,
      ),
    });
  };

  // Resume all previous flights, then lay the board out again with every one of them, so each
  // goes back to its own tile (layouts match flights by folder). Without this, flights arriving
  // one by one would fill tiles in arrival order.
  const resumeAll = async () => {
    // A flight whose folder is gone cannot start; its row says so and stays to be dismissed.
    const records = useBoard.getState().resumable.filter((r) => !r.folderGone);
    // One flight failing to start must not stop the others from being laid out.
    const results = await Promise.allSettled(records.map((r) => resume.one(r.id)));
    const created = results.flatMap((r) => (r.status === 'fulfilled' ? [r.value] : []));
    const failure = results.find((r) => r.status === 'rejected');
    if (!api) {
      if (failure) throw failure.reason;
      return;
    }
    const known = new Set(useBoard.getState().flights.map((f) => f.id));
    const all = onBoardOnly([
      ...useBoard.getState().flights,
      ...created.filter((f) => !known.has(f.id)),
    ]);
    if (built.current && !confirmUnsaved('Change the layout'))
      fillEmptyTiles(api, onBoardOnly(created));
    else restoreBoard(api, all, useBoard.getState().layouts.last, built.current);
    built.current = true;
    if (failure) throw failure.reason;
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
        <BoardHiddenContext.Provider value={boardHidden}>
          <OpenFileContext.Provider value={onOpenFile}>
            <MissionContext.Provider value={missionActions}>
              {/* While a flight's row is dragged, every tile is marked as a place to drop it. */}
              <div className={`board ${reorder.dragged === null ? '' : 'dragging-flight'}`}>
                {sidebar.collapsed && (
                  <aside className="flight-rail" aria-label="Flights">
                    <button
                      type="button"
                      className="sidebar-collapse"
                      ref={sidebarToggleRef}
                      aria-label="Show the flight list"
                      title={`Show the flight list (${hotkeys.sidebar})`}
                      onClick={() => toggleSidebar(true)}
                    >
                      &raquo;
                    </button>
                    <FlightRail
                      flights={listOrder(flights, flightOrder)}
                      onShow={(flight) => {
                        setListView(false);
                        revealFlight(api, flight);
                      }}
                      permissions={permissions.length}
                      onShowList={() => toggleSidebar(true)}
                    />
                  </aside>
                )}
                {/* Collapsed, the list is only hidden, so a rename or an open section is kept. */}
                <aside
                  className="flight-list"
                  aria-label="Flight list"
                  hidden={sidebar.collapsed}
                  style={{ width: sidebarDrag ?? sidebarFitted }}
                >
                  <SidebarResize
                    width={sidebarDrag ?? sidebarFitted}
                    dragging={sidebarDrag !== null}
                    onDrag={setSidebarDrag}
                    onChange={(width) => setSidebar({ ...sidebar, width })}
                  />
                  <div className="brand-bar">
                    <img src={markUrl} alt="" />
                    <span className="wordmark">FLIGHT DIRECTOR</span>
                  </div>
                  <div className="add-flight">
                    {/* One line that never wraps; the buttons give way a little first. */}
                    <div className="add-flight-row">
                      <button
                        type="button"
                        onClick={() => openLaunch('flights')}
                        title={`Launch flights in several folders, or a saved launch (${hotkeys.launch})`}
                      >
                        Launch
                      </button>
                      <button
                        type="button"
                        className="primary new-flight icon-only"
                        onClick={onAddFlight}
                        aria-label="+ Flight"
                        title="+ Flight: start a flight in a folder"
                      >
                        <NewFlightIcon />
                      </button>
                      <button
                        type="button"
                        onClick={() => openLaunch('mission')}
                        title={`New mission: a Flight Director plans a crew on one repo, runs it, and lands the result (${hotkeys.mission})`}
                      >
                        Mission
                      </button>
                      <button
                        type="button"
                        className="sidebar-collapse"
                        ref={sidebarToggleRef}
                        aria-label="Collapse the flight list"
                        title={`Collapse the flight list to a rail of status dots (${hotkeys.sidebar})`}
                        onClick={() => toggleSidebar(true)}
                      >
                        &laquo;
                      </button>
                    </div>
                    {addError && <p className="error">{addError}</p>}
                  </div>
                  {/* Above the part that scrolls, so every flight's prompt is answered in one place. */}
                  {(permissions.length > 0 || inTile.length > 0) && (
                    <section className="flight-permissions">
                      <div className="section-label">
                        Waiting on you{' '}
                        <span className="count">{permissions.length + inTile.length}</span>
                      </div>
                      <PermissionCards
                        name="Flights"
                        cards={permissions}
                        onAnswer={actions.answerFlightPermission}
                        onShow={missionActions.showFlight}
                      />
                      {/* A card that timed out: the flight still asks, in its tile only (#249). */}
                      {inTile.length > 0 && (
                        <ul className="permission-expired">
                          {inTile.map((card) => {
                            const flight = flights.find((f) => f.id === card.flightId);
                            return (
                              <li key={card.id}>
                                <span>
                                  <strong>{flight ? flightLabel(flight) : 'A flight'}</strong> still
                                  asks to use {card.tool}. Its card timed out, so answer in its
                                  tile.
                                </span>
                                <button
                                  type="button"
                                  onClick={() => missionActions.showFlight(card.flightId)}
                                >
                                  Go to tile
                                </button>
                              </li>
                            );
                          })}
                        </ul>
                      )}
                    </section>
                  )}
                  {/* Saved launches, Recent, and Mission history share what the flights leave. */}
                  <SidebarScroll className="sidebar-sections">
                    <SavedLaunches
                      launches={launches}
                      reload={launchOpen}
                      open={savedLaunchesOpen}
                      onToggle={() =>
                        saveLayouts({
                          ...useBoard.getState().layouts,
                          savedLaunchesOpen: !savedLaunchesOpen,
                        })
                      }
                      onLaunched={onLaunched}
                    />
                    <RecentFolders
                      launches={launches}
                      reload={`${launchOpen} ${flights.map((f) => f.id).join(' ')}`}
                      open={recentOpen}
                      onToggle={() =>
                        saveLayouts({ ...useBoard.getState().layouts, recentOpen: !recentOpen })
                      }
                      onStarted={onFlightStarted}
                      onLaunchIn={(folder) => {
                        setLaunchFolder(folder);
                        openLaunch('flights');
                      }}
                    />
                    <MissionHistory
                      missions={pastMissions(missions, flights)}
                      open={missionHistoryOpen}
                      onToggle={() =>
                        saveLayouts({
                          ...useBoard.getState().layouts,
                          missionHistoryOpen: !missionHistoryOpen,
                        })
                      }
                      onOpen={openMissionView}
                    />
                  </SidebarScroll>
                  {/* The flights scroll by themselves, so they always have room. */}
                  <SidebarScroll className="sidebar-flights">
                    <FlightListHead
                      flights={flights}
                      choice={listChoice}
                      onSort={(flightSort) =>
                        saveLayouts({ ...useBoard.getState().layouts, flightSort })
                      }
                      onStatus={setStatusFilter}
                      onQuery={setFlightQuery}
                    />
                    {/* While the pointer is over the list, no change of status moves a row. */}
                    <ul
                      className="flights"
                      ref={listKeys.list}
                      onPointerEnter={() => setPointerInList(true)}
                      onPointerLeave={() => setPointerInList(false)}
                      onKeyDown={(e) => {
                        // Ctrl+Z in the list takes back a Close while its Undo line shows.
                        const typing = e.target instanceof HTMLInputElement;
                        if (undo && !typing && e.ctrlKey && !e.shiftKey && e.key === 'z') {
                          e.preventDefault();
                          undoClose();
                          return;
                        }
                        // Esc clears the selection, once nothing on the row has taken it.
                        if (e.key === 'Escape' && !typing && chosen.length > 0) {
                          e.preventDefault();
                          clearSelection();
                          return;
                        }
                        // Alt+Up and Alt+Down move the row; the plain arrows move focus.
                        if (!reorder.onKeyDown(e)) listKeys.onKeyDown(e);
                      }}
                      onDragOver={reorder.onDragOver}
                      onDragLeave={reorder.onDragLeave}
                      onDrop={reorder.onDrop}
                      onFocus={listKeys.onFocus}
                      onBlur={listKeys.onBlur}
                    >
                      {listing.entries.map((entry) => {
                        if (!entry.group) return flightRow(entry.flight);
                        const { constellation, base, flights: members } = entry.group;
                        const collapsed = missionGroup(constellation.id) === 'collapsed';
                        return (
                          <li key={constellation.id} className="constellation">
                            <ConstellationHead
                              onAnswerPermission={actions.answerPermission}
                              onOpenMission={openMissionView}
                              constellation={constellation}
                              base={base}
                              members={members}
                              overlaps={overlaps}
                              collapsed={collapsed}
                              onToggleCollapsed={
                                listFiltered ? null : () => toggleMission(constellation.id)
                              }
                              onCloseMission={closeMission}
                              onError={setListError}
                              tabStop={listKeys.tabStop === missionRowKey(constellation.id)}
                            />
                            {!collapsed && <ul>{entry.shown.map(flightRow)}</ul>}
                          </li>
                        );
                      })}
                      {listing.ended.length > 0 && (
                        <li className="ended-group">
                          <button
                            type="button"
                            className="control-label section-toggle"
                            data-row={listFiltered ? undefined : ENDED_ROW}
                            tabIndex={listKeys.tabStop === ENDED_ROW ? 0 : -1}
                            aria-expanded={endedOpen || listFiltered}
                            disabled={listFiltered}
                            title={
                              listFiltered
                                ? 'Open while the list is filtered'
                                : endedOpen
                                  ? 'Hide the flights that have ended'
                                  : 'Show the flights that have ended'
                            }
                            onClick={() =>
                              saveLayouts({
                                ...useBoard.getState().layouts,
                                endedOpen: !endedOpen,
                              })
                            }
                          >
                            Ended <span className="count">{listing.ended.length}</span>
                          </button>
                          {(endedOpen || listFiltered) && <ul>{listing.ended.map(flightRow)}</ul>}
                        </li>
                      )}
                    </ul>
                    {listFiltered && listing.entries.length + listing.ended.length === 0 && (
                      <p className="flights-none">
                        No flight matches.
                        <button
                          type="button"
                          className="sidebar-link"
                          onClick={() => {
                            setStatusFilter(null);
                            setFlightQuery('');
                          }}
                        >
                          Show all
                        </button>
                      </p>
                    )}
                  </SidebarScroll>
                  {/* Under the list, not in it: never scrolled away, never covered by the Undo line,
                      which shows in their place while it is up (#283). */}
                  {!undo && (exited.length > 0 || finishedFlights.length > 0) && (
                    <div className="list-clear">
                      {exited.length > 0 && (
                        <button
                          type="button"
                          className="sidebar-link clear-exited"
                          title={clearExitedTitle(
                            exited,
                            missions.filter(missionOver).map((m) => m.id),
                          )}
                          onClick={clearExited}
                        >
                          Clear exited ({exited.length})
                        </button>
                      )}
                      {finishedFlights.length > 0 &&
                        (askingFinished ? (
                          <span className="clear-exited">
                            <InlineConfirm
                              {...clearFinishedConfirm(finishedFlights)}
                              onAnswer={(yes) => {
                                setAskingFinished(false);
                                if (yes) stopAndClose(finishedFlights);
                              }}
                            />
                          </span>
                        ) : (
                          <button
                            type="button"
                            className="sidebar-link clear-exited"
                            title="Stop every flight whose run is done or idle (in no mission) and remove it from the list, with one Undo. Asks once first."
                            onClick={() => setAskingFinished(true)}
                          >
                            Clear finished ({finishedFlights.length})
                          </button>
                        ))}
                    </div>
                  )}
                  <BulkBar
                    selected={chosen}
                    isPopped={(id) => poppedOut.includes(id)}
                    onRun={runBulk}
                    onPrompt={actions.prompt}
                    onClear={clearSelection}
                  />
                  <ListFoot
                    undo={undo}
                    onUndo={undoClose}
                    onExpire={flushClose}
                    error={listError}
                    onDismissError={() => setListError(null)}
                  />
                  <div className="sidebar-controls">
                    <div className="control-row">
                      <span className="control-label" aria-hidden="true">
                        Layout
                      </span>
                      <fieldset className="seg">
                        <legend className="sr-only">Layout</legend>
                        {PRESETS.map((p) => (
                          <button
                            key={p}
                            type="button"
                            title={`${p} tile${p === 1 ? '' : 's'} (${hotkeys[`preset${p}`]})`}
                            className={!listView && currentPreset === p ? 'on' : ''}
                            aria-pressed={!listView && currentPreset === p}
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
                      </fieldset>
                    </div>
                    <div className="control-row">
                      <span className="control-label" aria-hidden="true">
                        Panel
                      </span>
                      <fieldset className="seg">
                        <legend className="sr-only">Side panel</legend>
                        <button
                          type="button"
                          className={sidePanelShown && panelView === 'files' ? 'on' : ''}
                          title={`Files (${hotkeys.filesPanel})`}
                          aria-pressed={sidePanelShown && panelView === 'files'}
                          onClick={() => showView('files')}
                        >
                          Files
                        </button>
                        <button
                          type="button"
                          className={sidePanelShown && panelView === 'git' ? 'on' : ''}
                          title={`Git (${hotkeys.gitPanel} shows or hides the panel)`}
                          aria-pressed={sidePanelShown && panelView === 'git'}
                          onClick={() => showView('git')}
                        >
                          Git
                        </button>
                      </fieldset>
                    </div>
                    <LayoutPicker api={api} saveLayouts={saveLayouts} />
                  </div>
                  <SignInStatus />
                  <div className="sidebar-footer">
                    <button
                      type="button"
                      className="sidebar-link"
                      title="Notifications, font size, hotkeys, worktrees, missions, updates, logs, and about"
                      onClick={() => setSettingsOpen('notifications')}
                    >
                      Settings
                    </button>
                    {update && <span className="version">v{update.current}</span>}
                    {update?.available && (
                      <button
                        type="button"
                        className="sidebar-link update-link"
                        title={`Version ${update.available.version} is built. Open Settings to restart into it.`}
                        onClick={() => setSettingsOpen('notifications')}
                      >
                        Update ready
                      </button>
                    )}
                    <button
                      type="button"
                      className="sidebar-help"
                      aria-label="How FlightDirector works"
                      title={`How FlightDirector works: a guide to everything on the board (${helpKey})`}
                      onClick={() => setHelp({})}
                    >
                      ?
                    </button>
                  </div>
                </aside>
                <div className="main">
                  {disconnected && (
                    <p className="board-notice board-disconnected" role="alert">
                      <span>
                        Disconnected from FlightDirector. The board is out of date, and what you
                        type does not reach your flights.
                      </span>
                      <button
                        type="button"
                        className="primary"
                        title="Connect again and show the flights as they are now"
                        onClick={() => {
                          if (confirmUnsaved('Reconnect')) onReconnect();
                        }}
                      >
                        Reconnect
                      </button>
                    </p>
                  )}
                  {daemonError && (
                    <p className="board-notice board-daemon-error" role="status">
                      <span>
                        {daemonErrorNotice(daemonError)}
                        <span className="reason">Last error: {daemonError.reason}</span>
                      </span>
                      <button
                        type="button"
                        title="Hide this notice. It comes back if the daemon hits another error."
                        onClick={() => useBoard.setState({ daemonError: null })}
                      >
                        Dismiss
                      </button>
                    </p>
                  )}
                  {layoutsUnsaved && (
                    <p className="board-notice" role="status">
                      The layout could not be saved to layouts.json, so changes to it are lost when
                      the app restarts. The daemon log says why.
                    </p>
                  )}
                  {resumeUnsaved && (
                    <p className="board-notice" role="status">
                      Flights cannot be saved for resume: flights.json could not be read. They will
                      be saved once it can be.
                    </p>
                  )}
                  <ResumeBanner
                    onResumeAll={resumeAll}
                    onResume={resumeOne}
                    onDismiss={resume.dismiss}
                    onDismissOne={resume.dismissOne}
                  />
                  {listView && (
                    <ListView
                      api={api}
                      client={client}
                      onRemoveWorktree={onRemoveWorktree}
                      onStop={onStop}
                      onStopClose={onStopClose}
                      onPlace={startPlacing}
                      onResume={onResumeExited}
                      onRestart={onRestartExited}
                      onClose={onCloseFlight}
                      onPrompt={actions.prompt}
                      onOpen={(flight) => {
                        setListView(false);
                        revealFlight(api, flight);
                      }}
                    />
                  )}
                  <StartContext.Provider
                    value={{
                      addFlight: () => void onAddFlight(),
                      launch: () => openLaunch('flights'),
                      mission: () => openLaunch('mission'),
                    }}
                  >
                    <PromptContext.Provider value={actions.prompt}>
                      <TilesCoveredContext.Provider value={listView}>
                        {/* Dockview does not put className on its outer element, so a wrapper sizes and hides it. */}
                        <div className={`dock ${listView ? 'dock-hidden' : ''}`}>
                          <DockviewReact
                            theme={TILE_THEME}
                            components={components}
                            defaultTabComponent={FlightTab}
                            rightHeaderActionsComponent={TileStatus}
                            watermarkComponent={Watermark}
                            onReady={onReady}
                            onDidDrop={onDidDrop}
                          />
                        </div>
                      </TilesCoveredContext.Provider>
                    </PromptContext.Provider>
                  </StartContext.Provider>
                  {placing && api && !listView && (
                    <TilePicker
                      api={api}
                      flight={placing}
                      onPick={(group) => {
                        placeFlight(api, placing, group);
                        setPlacing(null);
                      }}
                      onCancel={() => setPlacing(null)}
                    />
                  )}
                </div>
                {sidePanelShown && (
                  <SidePanel
                    state={gitPanel}
                    onChange={setGitPanel}
                    // A closed flight is gone from the daemon: the panel waits for the next focus
                    // instead of asking about a flight that no longer exists.
                    flightId={
                      pinned
                        ? pinnedFlight
                        : flights.some((f) => f.id === gitFlight)
                          ? gitFlight
                          : null
                    }
                    pinned={pinned}
                    onPin={setPinnedFlight}
                    git={git}
                    onOpenDiff={onOpenDiff}
                    onReview={(flightId, which) => {
                      const f = flights.find((x) => x.id === flightId);
                      if (api && f) {
                        openReview(
                          api,
                          flightId,
                          which,
                          `${flightLabel(f)}: ${which === 'branch' ? 'branch changes' : 'changes'}`,
                        );
                      }
                    }}
                    onOpenFile={onOpenFile}
                  />
                )}
              </div>
              {launchOpen && (
                <LaunchDialog
                  onSaveSettings={saveSettings}
                  onHelp={(topic) => setHelp({ topic })}
                  launches={launches}
                  initialFolder={launchFolder}
                  initialKind={launchKind}
                  onLaunched={onLaunched}
                  onClose={() => {
                    setLaunchOpen(false);
                    setLaunchFolder(null);
                  }}
                />
              )}
              {settingsOpen !== null && (
                <SettingsDialog
                  launches={launches}
                  initialPage={settingsOpen}
                  onSaveSettings={saveSettings}
                  onClose={() => setSettingsOpen(null)}
                  onHelp={() => {
                    setSettingsOpen(null);
                    setHelp({});
                  }}
                />
              )}
              {help && <HelpDialog topic={help.topic} onClose={() => setHelp(null)} />}
              {switcherOpen && (
                <Switcher
                  commands={commands}
                  onClose={() => setSwitcherOpen(false)}
                  onPick={(flight) => revealFlight(api, flight)}
                  onSearch={actions.search}
                  onFind={(flight, query) => {
                    revealFlight(api, flight);
                    useBoard.setState({ findRequest: { flightId: flight.id, query } });
                  }}
                />
              )}
            </MissionContext.Provider>
          </OpenFileContext.Provider>
        </BoardHiddenContext.Provider>
      </GitContext.Provider>
    </ClientContext.Provider>
  );
}
