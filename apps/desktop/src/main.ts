import { type ChildProcessByStdio, spawn } from 'node:child_process';
import path from 'node:path';
import { createInterface } from 'node:readline';
import type { Readable, Writable } from 'node:stream';
import { fileURLToPath } from 'node:url';
import { type DaemonConnection, DaemonReady } from '@fd/shared';
import { app, BrowserWindow, dialog, globalShortcut, ipcMain, Menu } from 'electron';
import { parseDevCwds } from './dev-cwds.js';

const here = path.dirname(fileURLToPath(import.meta.url));

/**
 * Start the daemon with Electron's own Node runtime, so node-pty loads against the same binary
 * in development and in a packaged app. Resolves with the ready line it prints on stdout.
 */
function startDaemon(): Promise<{
  child: ChildProcessByStdio<Writable, Readable, null>;
  ready: DaemonReady;
}> {
  const entry = fileURLToPath(import.meta.resolve('@fd/daemon/main'));
  const child = spawn(process.execPath, [entry], {
    env: { ...process.env, ELECTRON_RUN_AS_NODE: '1', FD_DATA_DIR: app.getPath('userData') },
    stdio: ['pipe', 'pipe', 'inherit'],
    windowsHide: true,
  });
  return new Promise((resolve, reject) => {
    const lines = createInterface({ input: child.stdout });
    lines.once('line', (line) => {
      try {
        resolve({ child, ready: DaemonReady.parse(JSON.parse(line)) });
      } catch (err) {
        reject(new Error(`daemon sent an invalid ready line: ${line}`, { cause: err }));
      }
    });
    child.once('exit', (code) => reject(new Error(`daemon exited before ready (code ${code})`)));
  });
}

/**
 * Replace Electron's default menu. Its accelerators (Ctrl+R reload, Ctrl+C/V/A edit roles, and
 * so on) fire before the page sees the key, so they would steal keys from the terminals. Only
 * dev builds get a menu, with reload and DevTools on keys a terminal does not need. The menu
 * bar stays hidden; its accelerators still work.
 */
function installMenu(): void {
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

function createWindow(): BrowserWindow {
  const win = new BrowserWindow({
    width: 1200,
    height: 800,
    backgroundColor: '#1e1e1e',
    title: 'FlightDirector',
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

  const devUrl = process.env.FD_UI_URL;
  if (devUrl) void win.loadURL(devUrl);
  else void win.loadFile(path.join(here, '..', '..', 'ui', 'dist', 'index.html'));
  return win;
}

/** Bring the window to the front, restoring it if minimized. */
function showWindow(win: BrowserWindow): void {
  if (win.isMinimized()) win.restore();
  win.show();
  win.focus();
}

/**
 * Ctrl+Alt+N from anywhere: bring FlightDirector forward and jump to the next flight that needs
 * the user. The renderer picks the flight, since it knows which one is focused.
 */
function registerHotkeys(win: BrowserWindow): void {
  const ok = globalShortcut.register('Ctrl+Alt+N', () => {
    showWindow(win);
    win.webContents.send('fd:next-flight');
  });
  if (!ok) console.error('Ctrl+Alt+N is taken by another app; next-flight hotkey is off');
  app.on('will-quit', () => globalShortcut.unregisterAll());
}

app
  .whenReady()
  .then(async () => {
    const { child, ready } = await startDaemon();
    const connection: DaemonConnection = {
      port: ready.port,
      token: ready.token,
      devCwds: parseDevCwds(process.env.FD_DEV_CWD, process.cwd()),
    };
    ipcMain.handle('fd:connection', () => connection);
    // The folder for a new flight. Only the path the user picked goes back to the renderer.
    ipcMain.handle('fd:pick-folder', async (event) => {
      const win = BrowserWindow.fromWebContents(event.sender);
      const options = { title: 'Start a flight in...', properties: ['openDirectory' as const] };
      const result = win
        ? await dialog.showOpenDialog(win, options)
        : await dialog.showOpenDialog(options);
      return result.canceled ? null : (result.filePaths[0] ?? null);
    });

    // M0 has no Close vs Quit yet: closing the window quits. Closing the daemon's stdin
    // makes it stop every flight; this also happens if this process dies.
    app.on('will-quit', () => child.stdin.end());
    app.on('window-all-closed', () => app.quit());

    installMenu();
    registerHotkeys(createWindow());
  })
  .catch((err: unknown) => {
    dialog.showErrorBox('FlightDirector could not start', String(err));
    app.quit();
  });
