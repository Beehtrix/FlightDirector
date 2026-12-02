import { createContext } from 'react';
import type { DaemonClient } from './client';
import type { GitApi } from './GitPanel';

/** The window's daemon client, for tiles rendered inside dockview. */
export const ClientContext = createContext<DaemonClient | null>(null);
/** Git queries, for diff tiles rendered inside dockview. */
export const GitContext = createContext<GitApi | null>(null);
/**
 * True while the list view replaces the tiles or the window is hidden in the tray: terminals
 * detach, as for any hidden tile.
 */
export const TilesHiddenContext = createContext(false);
/**
 * True while the window is hidden in the tray: the side panel and diff and file tabs run no git
 * until it shows again.
 */
export const BoardHiddenContext = createContext(false);
/** Open a flight's file in the editor (flight id, repo path, tab title), for diff tabs. */
export const OpenFileContext = createContext<
  ((flightId: string, path: string, name: string) => void) | null
>(null);
