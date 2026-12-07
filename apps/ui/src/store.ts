import type {
  BoardNote,
  FlightInfo,
  FlightRecord,
  HotkeyAction,
  LayoutsState,
  MissionInfo,
  MissionLogEntry,
  PermissionCard,
  Settings,
  ToolName,
  UpdateStatus,
} from '@fd/shared';
import { create } from 'zustand';
import type { DaemonError } from './daemonError';
import type { CloseState } from './pendingClose';
import type { FlightActionId } from './rowActions';

interface BoardState extends CloseState {
  /**
   * The flights the app shows, in creation order: every flight the daemon last pushed, but those
   * closed in the app whose close has not reached the daemon yet (pendingClose.ts).
   */
  flights: FlightInfo[];
  /** Saved layouts, loaded from the daemon on start and written back on every change. */
  layouts: LayoutsState;
  /** Previous flights offered for resume, until resumed or dismissed. */
  resumable: FlightRecord[];
  /** The daemon could not read flights.json, so flights are not being saved for resume. */
  resumeUnsaved: boolean;
  /** The last layouts.json save failed: the board's layout changes are not kept past a restart. */
  layoutsUnsaved: boolean;
  /** Bumped per flight when the daemon says its repo changed; git views refetch on change. */
  gitTicks: Record<string, number>;
  /** The user's settings (hotkey overrides), loaded from the daemon. */
  settings: Settings;
  /** Global hotkeys Electron main could not register, because another app holds them. */
  unavailableHotkeys: HotkeyAction[];
  /** True while the hotkeys dialog records a key press, so hotkeys stand down. */
  recordingHotkey: boolean;
  /** Flights open in their own pop-out windows; the board does not show them. */
  poppedOut: string[];
  /** The installed app's version and any newer build, from Electron main. */
  update: UpdateStatus | null;
  /** Panel ids of file tabs with unsaved edits, for the tab's dot and close confirm. */
  unsavedFiles: string[];
  /** Each constellation's board notes, by constellation id, as last pushed by the daemon. */
  boardNotes: Record<string, BoardNote[]>;
  /** Flight Director missions, as last pushed by the daemon. */
  missions: MissionInfo[];
  /** Whether the daemon has sent its missions yet; until then a mission not in the list may still exist. */
  missionsKnown: boolean;
  /** Permissions that flights in no mission are waiting on, as last pushed by the daemon. */
  permissions: PermissionCard[];
  /** Cards that timed out while their flight still waits, so the board says to answer in the tile (#249). */
  expiredPermissions: PermissionCard[];
  /** A flight action the command palette asked for, run by that flight's sidebar row (#251). */
  rowRequest: { flightId: string; action: FlightActionId } | null;
  /** Mission logs read so far, by mission id; live lines are added as they are written. */
  missionLogs: Record<string, MissionLogEntry[]>;
  /** The socket to the daemon closed: the board is stale and input goes nowhere until a reconnect. */
  disconnected: boolean;
  /** Errors the daemon hit and carried on from, until the notice is dismissed. */
  daemonError: DaemonError | null;
  /** Programs the daemon did not find when it started (its preflight); the empty board says so. */
  missingTools: ToolName[];
}

export const useBoard = create<BoardState>()(() => ({
  flights: [],
  everyFlight: [],
  hidden: [],
  undo: null,
  layouts: { last: null, saved: [] },
  resumable: [],
  resumeUnsaved: false,
  layoutsUnsaved: false,
  gitTicks: {},
  settings: {},
  unavailableHotkeys: [],
  recordingHotkey: false,
  poppedOut: [],
  update: null,
  unsavedFiles: [],
  boardNotes: {},
  missions: [],
  missionsKnown: false,
  permissions: [],
  expiredPermissions: [],
  rowRequest: null,
  missionLogs: {},
  disconnected: false,
  daemonError: null,
  missingTools: [],
}));

/**
 * Before the board is replaced (a preset, a saved layout, a launch): true if no file tab has
 * unsaved edits, or the user agrees to lose them. Closing one such tab asks the same way.
 */
export function confirmDiscardUnsaved(): boolean {
  const n = useBoard.getState().unsavedFiles.length;
  if (n === 0) return true;
  const files = n === 1 ? 'A file has' : `${n} files have`;
  return window.confirm(`${files} unsaved changes. Change the layout and discard them?`);
}

/**
 * Before the board reconnects to the daemon, which builds it again: true if no file tab has
 * unsaved edits, or the user agrees to lose them.
 */
export function confirmReconnectUnsaved(): boolean {
  const n = useBoard.getState().unsavedFiles.length;
  if (n === 0) return true;
  const files = n === 1 ? 'A file has' : `${n} files have`;
  return window.confirm(`${files} unsaved changes. Reconnect and discard them?`);
}

/**
 * Before flights close and take their tabs with them: true if none of the given panels has
 * unsaved edits, or the user agrees to lose them.
 */
export function confirmCloseUnsaved(panelIds: string[]): boolean {
  const unsaved = useBoard.getState().unsavedFiles;
  const n = panelIds.filter((id) => unsaved.includes(id)).length;
  if (n === 0) return true;
  const files = n === 1 ? 'A file has' : `${n} files have`;
  return window.confirm(`${files} unsaved changes. Close and discard them?`);
}
