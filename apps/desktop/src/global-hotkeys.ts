import { bindingProblem, DEFAULT_HOTKEYS } from '@fd/shared';
import { app, type BrowserWindow, globalShortcut, ipcMain } from 'electron';
import { fromWindow } from './checks.js';
import { applyBindings } from './hotkey-bindings.js';
import { showWindow } from './windows.js';

type GlobalAction = 'nextFlight' | 'showHide' | 'assistant';

/**
 * The global hotkeys, which work while another app has focus. Next flight brings FlightDirector
 * forward and lets the renderer pick the flight (it knows which one is focused); show/hide hides
 * the window when it is in front and brings it forward otherwise; Assistant brings it forward and
 * lets the renderer show the Assistant's tile. The renderer sends the user's bindings (an empty
 * one for the Assistant while it is off, so the key stays free); until then the defaults apply.
 */
export function registerHotkeys(win: BrowserWindow): void {
  const run: Record<GlobalAction, () => void> = {
    nextFlight: () => {
      showWindow(win);
      win.webContents.send('fd:next-flight');
    },
    showHide: () => {
      if (win.isVisible() && win.isFocused()) win.hide();
      else showWindow(win);
    },
    assistant: () => {
      showWindow(win);
      win.webContents.send('fd:assistant');
    },
  };
  const current: Partial<Record<GlobalAction, string>> = {};

  /** Re-register with these bindings; returns the actions another app already holds. */
  const apply = (bindings: Record<GlobalAction, string>): GlobalAction[] =>
    applyBindings(globalShortcut, current, bindings, run, (b) => bindingProblem(b) === null);

  apply({
    nextFlight: DEFAULT_HOTKEYS.nextFlight,
    showHide: DEFAULT_HOTKEYS.showHide,
    // Not until the renderer says the Assistant is on.
    assistant: '',
  });
  ipcMain.handle('fd:set-global-hotkeys', (event, raw: unknown) => {
    if (!fromWindow(event, win.webContents) || typeof raw !== 'object' || raw === null) return [];
    const given = raw as Record<string, unknown>;
    const pick = (a: GlobalAction) =>
      typeof given[a] === 'string' ? (given[a] as string) : DEFAULT_HOTKEYS[a];
    return apply({
      nextFlight: pick('nextFlight'),
      showHide: pick('showHide'),
      assistant: pick('assistant'),
    });
  });
  app.on('will-quit', () => globalShortcut.unregisterAll());
}
