import { existsSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { app, BrowserWindow, Menu } from 'electron';
import { devUiUrl } from './checks.js';

/** This app's compiled code folder (dist), for the preload, the UI, and build-info.json. */
export const here = path.dirname(fileURLToPath(import.meta.url));

/** The icons drawn by scripts/make-icons.mjs, shipped beside dist in the app. */
export const assets = path.join(here, '..', 'assets');

/**
 * Replace Electron's default menu. Its accelerators (Ctrl+R reload, Ctrl+C/V/A edit roles, and
 * so on) fire before the page sees the key, so they would steal keys from the terminals. Only
 * dev builds get a menu, with reload and DevTools on keys a terminal does not need. The menu
 * bar stays hidden; its accelerators still work.
 */
export function installMenu(): void {
  if (app.isPackaged) {
    Menu.setApplicationMenu(null);
    return;
  }
  Menu.setApplicationMenu(
    Menu.buildFromTemplate([
      {
        label: 'Dev',
        submenu: [
          { label: 'Reload', accelerator: 'Ctrl+Shift+R', role: 'reload' },
          { label: 'Toggle DevTools', accelerator: 'F12', role: 'toggleDevTools' },
        ],
      },
    ]),
  );
}

// The Vite dev server (pnpm dev). The installed app never loads anything but its built UI.
const devUrl = devUiUrl(process.env.FD_UI_URL, app.isPackaged);

/**
 * The built UI: beside the app in an installed build (packaging copies it to ui/), or in the
 * monorepo's apps/ui/dist when run from the repo (FlightDirector.cmd).
 */
function uiIndex(): string {
  const installed = path.join(here, '..', 'ui', 'index.html');
  return existsSync(installed)
    ? installed
    : path.join(here, '..', '..', 'ui', 'dist', 'index.html');
}

/**
 * A window running the UI, sandboxed, with no navigation or new windows. `hash` selects a mode:
 * empty for the board, "popout=<flightId>" for one flight in its own window.
 */
export function createWindow(
  hash = '',
  bounds: { width: number; height: number; x?: number; y?: number } = { width: 1200, height: 800 },
): BrowserWindow {
  const win = new BrowserWindow({
    ...bounds,
    backgroundColor: '#1e1e1e',
    title: 'FlightDirector',
    icon: path.join(assets, 'icon.ico'),
    webPreferences: {
      preload: path.join(here, 'preload.cjs'),
      contextIsolation: true,
      sandbox: true,
      nodeIntegration: false,
    },
  });
  win.setMenuBarVisibility(false);
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  win.webContents.on('will-navigate', (event) => event.preventDefault());

  if (devUrl) void win.loadURL(hash ? `${devUrl}#${hash}` : devUrl);
  else void win.loadFile(uiIndex(), { hash });
  return win;
}

/** Bring a window to the front, restoring it if minimized. */
export function showWindow(win: BrowserWindow): void {
  if (win.isMinimized()) win.restore();
  win.show();
  win.focus();
}
