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
