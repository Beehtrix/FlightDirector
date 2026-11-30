import { bindingProblem, DEFAULT_HOTKEYS } from '@fd/shared';
import { app, type BrowserWindow, globalShortcut, ipcMain } from 'electron';
import { fromWindow } from './checks.js';
import { showWindow } from './windows.js';

type GlobalAction = 'nextFlight' | 'showHide';

/**
 * The global hotkeys, which work while another app has focus. Next flight brings FlightDirector
 * forward and lets the renderer pick the flight (it knows which one is focused); show/hide hides
 * the window when it is in front and brings it forward otherwise. The renderer sends the user's
 * bindings; until then the defaults apply.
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
  };
  const current: Partial<Record<GlobalAction, string>> = {};

  /** Re-register with these bindings; returns the actions another app already holds. */
  const apply = (bindings: Record<GlobalAction, string>): GlobalAction[] => {
    const failed: GlobalAction[] = [];
    for (const action of Object.keys(run) as GlobalAction[]) {
      const old = current[action];
      if (old) globalShortcut.unregister(old);
      delete current[action];
      const binding = bindings[action];
      if (bindingProblem(binding) !== null) continue;
      if (globalShortcut.register(binding, run[action])) current[action] = binding;
      else failed.push(action);
    }
    return failed;
  };

  apply({ nextFlight: DEFAULT_HOTKEYS.nextFlight, showHide: DEFAULT_HOTKEYS.showHide });
  ipcMain.handle('fd:set-global-hotkeys', (event, raw: unknown) => {
    if (!fromWindow(event, win.webContents) || typeof raw !== 'object' || raw === null) return [];
    const given = raw as Record<string, unknown>;
    const pick = (a: GlobalAction) =>
      typeof given[a] === 'string' ? (given[a] as string) : DEFAULT_HOTKEYS[a];
    return apply({ nextFlight: pick('nextFlight'), showHide: pick('showHide') });
  });
  app.on('will-quit', () => globalShortcut.unregisterAll());
}
