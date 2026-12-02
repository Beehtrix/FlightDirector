import { type BrowserWindow, ipcMain } from 'electron';
import { fromWindow, isPopoutId } from './checks.js';
import type { Rect } from './window-state.js';
import { createWindow, showWindow } from './windows.js';

/**
 * Pop-out windows: one flight each, for another monitor. The board learns which flights are
 * popped out, so it never shows one twice. Closing a pop-out returns its flight to the list.
 */
export function startPopouts(
  board: BrowserWindow,
  place: { bounds(): Rect | undefined; remember(bounds: Rect): void },
): { closeAll(): void } {
  const popouts = new Map<string, BrowserWindow>();
  const announce = () => {
    if (!board.isDestroyed()) board.webContents.send('fd:popouts', [...popouts.keys()]);
  };

  ipcMain.handle('fd:popout', (event, flightId: unknown, title: unknown) => {
    if (!fromWindow(event, board.webContents) || !isPopoutId(flightId)) return;
    const open = popouts.get(flightId);
    if (open) {
      showWindow(open);
      return;
    }
    // Where the last pop-out was (another monitor, usually), else a default size.
    const win = createWindow(
      `popout=${encodeURIComponent(flightId)}`,
      place.bounds() ?? { width: 900, height: 600 },
    );
    win.on('close', () => place.remember(win.getNormalBounds()));
    if (typeof title === 'string') win.setTitle(`${title.slice(0, 200)} - FlightDirector`);
    popouts.set(flightId, win);
    win.on('closed', () => {
      popouts.delete(flightId);
      announce();
    });
    announce();
  });

  ipcMain.on('fd:focus-popout', (event, flightId: unknown) => {
    if (!fromWindow(event, board.webContents) || typeof flightId !== 'string') return;
    const win = popouts.get(flightId);
    if (win) showWindow(win);
  });

  // The board asks on load (for example after a reload), so it never misses an open pop-out.
  ipcMain.handle('fd:get-popouts', (event) =>
    fromWindow(event, board.webContents) ? [...popouts.keys()] : [],
  );

  return {
    // After a daemon restart their flights are gone (resumed flights get new ids).
    closeAll: () => {
      for (const win of popouts.values()) win.close();
    },
  };
}
