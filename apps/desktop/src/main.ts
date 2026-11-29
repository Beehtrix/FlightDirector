import { type ChildProcessByStdio, spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { createReadStream, existsSync, type FSWatcher, watch as fsWatch } from 'node:fs';
import { readFile, stat, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { createInterface } from 'node:readline';
import type { Readable, Writable } from 'node:stream';
import { fileURLToPath } from 'node:url';
import {
  bindingProblem,
  type DaemonConnection,
  DaemonReady,
  DEFAULT_HOTKEYS,
  FlightList,
  HoustonState,
  type UpdateStatus,
} from '@fd/shared';
import {
  app,
  BrowserWindow,
  dialog,
  globalShortcut,
  ipcMain,
  Menu,
  Notification,
  nativeImage,
  shell,
  Tray,
} from 'electron';
import { parseDevCwds } from './dev-cwds.js';
import { circleBitmap, newlyBlocked, traySummary } from './houston.js';
import { installerPath, parseManifest, updateFrom } from './update.js';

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
function createWindow(
  hash = '',
  size: { width: number; height: number } = { width: 1200, height: 800 },
): BrowserWindow {
  const win = new BrowserWindow({
    ...size,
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
  if (devUrl) void win.loadURL(hash ? `${devUrl}#${hash}` : devUrl);
  else void win.loadFile(uiIndex(), { hash });
  return win;
}

/**
 * In-app updates from a folder of builds (docs/SPEC.md, Updates). `pnpm package` writes the
 * installer and update.json there. The folder is the user's choice (saved in userData, set only
 * through a folder picker, never by the page) or else the one recorded at build time in
 * build-info.json. Installing verifies the installer's size and SHA-512, runs it silently with
 * --force-run (it reopens the app), and quits.
 */
function startUpdates(board: BrowserWindow, prepareQuit: () => Promise<boolean>): void {
  const sourceFile = path.join(app.getPath('userData'), 'update-source.json');
  const buildInfo = path.join(here, '..', 'build-info.json');
  let source: string | null = null;
  let watcher: FSWatcher | null = null;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let status: UpdateStatus = {
    current: app.getVersion(),
    source: null,
    available: null,
    canInstall: app.isPackaged,
    error: null,
  };

  const readSource = async (): Promise<string | null> => {
    for (const file of [sourceFile, buildInfo]) {
      try {
        const value = (JSON.parse(await readFile(file, 'utf8')) as { updateSource?: unknown })
          .updateSource;
        if (typeof value === 'string' && path.isAbsolute(value)) return value;
      } catch {
        // Not there; try the next.
      }
    }
    return null;
  };

  const check = async (): Promise<UpdateStatus> => {
    let available = null;
    let error: string | null = null;
    if (source) {
      try {
        available = updateFrom(
          app.getVersion(),
          parseManifest(await readFile(path.join(source, 'update.json'), 'utf8')),
        );
      } catch (err) {
        error = existsSync(source)
          ? 'No build found in the update folder yet.'
          : `The update folder is missing: ${String((err as Error).message ?? err)}`;
      }
    }
    status = { ...status, source, available, error };
    if (!board.isDestroyed()) board.webContents.send('fd:update-status', status);
    return status;
  };

  // A new build appears as soon as `pnpm package` writes update.json.
  const watchSource = () => {
    watcher?.close();
    watcher = null;
    if (!source || !existsSync(source)) return;
    try {
      watcher = fsWatch(source, { persistent: false }, () => {
        clearTimeout(timer);
        timer = setTimeout(() => void check(), 1000);
      });
      watcher.on('error', () => watcher?.close());
    } catch {
      // Cannot watch; Check now still works.
    }
  };

  void readSource().then((s) => {
    source = s;
    watchSource();
    void check();
  });

  const fromBoard = (event: Electron.IpcMainInvokeEvent) => event.sender === board.webContents;

  ipcMain.handle('fd:get-update-status', (event) => (fromBoard(event) ? check() : null));

  ipcMain.handle('fd:choose-update-source', async (event) => {
    if (!fromBoard(event)) return null;
    const result = await dialog.showOpenDialog(board, {
      title: 'Folder with FlightDirector builds (release\\dist)',
      properties: ['openDirectory'],
    });
    const chosen = result.canceled ? null : (result.filePaths[0] ?? null);
    if (chosen) {
      source = chosen;
      await writeFile(sourceFile, JSON.stringify({ updateSource: chosen }, null, 2), 'utf8');
      watchSource();
    }
    return check();
  });

  ipcMain.handle('fd:install-update', async (event) => {
    if (!fromBoard(event)) return 'not allowed';
    const current = await check();
    if (!current.canInstall)
      return 'Updates install into the installed app, not a copy run from the repo.';
    const update = current.available;
    if (!update || !source) return 'No update is available.';
    const exe = installerPath(source, update.file);
    if (!exe) return 'The update names an installer outside its folder.';
    try {
      if ((await stat(exe)).size !== update.size)
        return 'The installer is not the size its update.json says.';
      const hash = createHash('sha512');
      await new Promise<void>((resolve, reject) => {
        createReadStream(exe)
          .on('data', (d) => hash.update(d))
          .on('end', resolve)
          .on('error', reject);
      });
      if (hash.digest('hex') !== update.sha512) return 'The installer does not match its checksum.';
    } catch (err) {
      return `Could not read the installer: ${String(err)}`;
    }
    if (!(await prepareQuit())) return 'cancelled';
    // Silent install, then the installer reopens the app (--force-run). Detached, so it outlives us.
    spawn(exe, ['/S', '--force-run'], {
      detached: true,
      stdio: 'ignore',
      windowsHide: true,
    }).unref();
    app.quit();
    return null;
  });
}

/**
 * Pop-out windows: one flight each, for another monitor. The board learns which flights are
 * popped out, so it never shows one twice. Closing a pop-out returns its flight to the list.
 */
function startPopouts(board: BrowserWindow): void {
  const popouts = new Map<string, BrowserWindow>();
  const announce = () => {
    if (!board.isDestroyed()) board.webContents.send('fd:popouts', [...popouts.keys()]);
  };

  ipcMain.handle('fd:popout', (event, flightId: unknown, title: unknown) => {
    if (event.sender !== board.webContents || typeof flightId !== 'string') return;
    if (!/^[\w-]{1,64}$/.test(flightId)) return;
    const open = popouts.get(flightId);
    if (open) {
      showWindow(open);
      return;
    }
    const win = createWindow(`popout=${encodeURIComponent(flightId)}`, { width: 900, height: 600 });
    if (typeof title === 'string') win.setTitle(`${title.slice(0, 200)} - FlightDirector`);
    popouts.set(flightId, win);
    win.on('closed', () => {
      popouts.delete(flightId);
      announce();
    });
    announce();
  });

  ipcMain.on('fd:focus-popout', (event, flightId: unknown) => {
    if (event.sender !== board.webContents || typeof flightId !== 'string') return;
    const win = popouts.get(flightId);
    if (win) showWindow(win);
  });

  // The board asks on load (for example after a reload), so it never misses an open pop-out.
  ipcMain.handle('fd:get-popouts', (event) =>
    event.sender === board.webContents ? [...popouts.keys()] : [],
  );
}

// Toasts need an app identity on Windows. Unpackaged, Electron's own exe stands in for it.
// Installed, it matches the installer's appId (scripts/electron-builder.json), which Windows ties
// to the Start menu shortcut.
app.setAppUserModelId(app.isPackaged ? 'com.flightdirector.app' : process.execPath);

const RED = [241, 76, 76] as const;
const GRAY = [150, 150, 150] as const;

function dot(rgb: readonly [number, number, number], size = 16) {
  return nativeImage.createFromBitmap(circleBitmap(size, rgb), { width: size, height: size });
}

/**
 * Houston: a toast when a flight newly needs the user (unless the window has focus, where the
 * badge is already in view), a red overlay on the taskbar button, and a red tray dot while any
 * flight needs the user. Clicking a toast focuses that flight.
 */
function startHouston(win: BrowserWindow, tray: AppTray): void {
  let blocked = new Set<string>();
  // Held so click handlers stay alive, and closed once the flight no longer needs the user.
  const toasts = new Map<string, Notification>();

  ipcMain.on('fd:houston', (event, raw: unknown) => {
    if (event.sender !== win.webContents) return;
    const parsed = HoustonState.safeParse(raw);
    if (!parsed.success) return;
    const now = parsed.data.blocked;

    if (!win.isFocused() && Notification.isSupported()) {
      for (const flight of newlyBlocked(blocked, now)) {
        const toast = new Notification({
          title: `${flight.name} needs you`,
          body: flight.notice ?? 'Claude is waiting for you.',
        });
        toast.on('click', () => {
          showWindow(win);
          win.webContents.send('fd:focus-flight', flight.id);
        });
        toast.show();
        toasts.set(flight.id, toast);
      }
    }
    for (const [id, toast] of toasts) {
      if (!now.some((f) => f.id === id)) {
        toast.close();
        toasts.delete(id);
      }
    }
    blocked = new Set(now.map((f) => f.id));

    const count = now.length;
    const summary = traySummary(parsed.data.active, count);
    win.setOverlayIcon(count > 0 ? dot(RED) : null, count > 0 ? summary : '');
    tray.update(summary, count > 0);
  });
}

interface AppTray {
  /** Show a one-line summary in the tooltip and menu, and the red dot while anything is blocked. */
  update(summary: string, blocked: boolean): void;
  /** Show a one-time note from the tray icon. */
  note(title: string, content: string): void;
}

/** The tray icon: click to show the window; its menu shows the counts, the window, and Quit. */
function createTray(win: BrowserWindow, requestQuit: () => void): AppTray {
  const tray = new Tray(dot(GRAY));
  tray.on('click', () => showWindow(win));
  const update = (summary: string, blocked: boolean) => {
    tray.setImage(dot(blocked ? RED : GRAY));
    tray.setToolTip(`FlightDirector: ${summary}`);
    tray.setContextMenu(
      Menu.buildFromTemplate([
        { label: summary, enabled: false },
        { type: 'separator' },
        { label: 'Show FlightDirector', click: () => showWindow(win) },
        { label: 'Quit FlightDirector', click: requestQuit },
      ]),
    );
  };
  update(traySummary(0, 0), false);
  return { update, note: (title, content) => tray.displayBalloon({ title, content }) };
}

/** The daemon's flight list, or null if it cannot be read (then Quit does not ask). */
async function daemonFlights(conn: DaemonConnection): Promise<FlightList | null> {
  try {
    const res = await fetch(`http://127.0.0.1:${conn.port}/flights`, {
      headers: { Authorization: `Bearer ${conn.token}` },
    });
    return FlightList.parse(await res.json());
  } catch {
    return null;
  }
}

/** Bring the window to the front, restoring it if minimized. */
function showWindow(win: BrowserWindow): void {
  if (win.isMinimized()) win.restore();
  win.show();
  win.focus();
}

type GlobalAction = 'nextFlight' | 'showHide';

/**
 * The global hotkeys, which work while another app has focus. Next flight brings FlightDirector
 * forward and lets the renderer pick the flight (it knows which one is focused); show/hide hides
 * the window when it is in front and brings it forward otherwise. The renderer sends the user's
 * bindings; until then the defaults apply.
 */
function registerHotkeys(win: BrowserWindow): void {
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
    if (event.sender !== win.webContents || typeof raw !== 'object' || raw === null) return [];
    const given = raw as Record<string, unknown>;
    const pick = (a: GlobalAction) =>
      typeof given[a] === 'string' ? (given[a] as string) : DEFAULT_HOTKEYS[a];
    return apply({ nextFlight: pick('nextFlight'), showHide: pick('showHide') });
  });
  app.on('will-quit', () => globalShortcut.unregisterAll());
}

if (!app.requestSingleInstanceLock()) app.exit(0);

app
  .whenReady()
  .then(async () => {
    let daemon = await startDaemon();
    // Updated in place when the daemon is restarted; the renderer reads it on every load.
    const connection: DaemonConnection = {
      port: daemon.ready.port,
      token: daemon.ready.token,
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

    // Quit ends this process, and closing the daemon's stdin makes it stop every flight. That
    // also happens if this process dies.
    app.on('will-quit', () => daemon.child.stdin.end());

    installMenu();
    const win = createWindow();

    // Close hides the window; flights keep running. Only Quit stops them (docs/SPEC.md, Lifecycle).
    let quitting = false;
    let toldAboutTray = false;
    win.on('close', (event) => {
      if (quitting) return;
      event.preventDefault();
      win.hide();
      if (!toldAboutTray) {
        toldAboutTray = true;
        tray.note(
          'FlightDirector is still running',
          'Your flights keep going. Quit from the tray icon menu.',
        );
      }
    });

    let asking = false;
    /** True unless a flight is working and the user cancels. `action` names the button. */
    const confirmStop = async (action: string, detail: string): Promise<boolean> => {
      const working = (await daemonFlights(connection))?.filter((f) => f.status === 'working');
      if (!working || working.length === 0) return true;
      const n = working.length;
      const { response } = await dialog.showMessageBox(win, {
        type: 'question',
        buttons: [action, 'Cancel'],
        defaultId: 1,
        cancelId: 1,
        title: 'FlightDirector',
        message: `${n} flight${n === 1 ? ' is' : 's are'} still working.`,
        detail,
      });
      return response === 0;
    };
    const requestQuit = async () => {
      if (asking) return;
      asking = true;
      try {
        if (
          !(await confirmStop(
            'Quit',
            'Quitting stops every flight. You can resume them the next time you start.',
          ))
        ) {
          return;
        }
        quitting = true;
        app.quit();
      } finally {
        asking = false;
      }
    };
    // Links out from the git panel. Only GitHub https URLs, so a page can never make the app open
    // an arbitrary program or file.
    ipcMain.on('fd:open-external', (event, raw: unknown) => {
      if (event.sender !== win.webContents || typeof raw !== 'string') return;
      let url: URL;
      try {
        url = new URL(raw);
      } catch {
        return;
      }
      if (url.protocol === 'https:' && url.hostname === 'github.com')
        void shell.openExternal(url.href);
    });
    ipcMain.on('fd:quit', (event) => {
      if (event.sender === win.webContents) void requestQuit();
    });

    const tray = createTray(win, () => void requestQuit());
    registerHotkeys(win);
    startHouston(win, tray);
    startPopouts(win);
    startUpdates(win, async () => {
      if (asking) return false;
      asking = true;
      try {
        const ok = await confirmStop(
          'Update',
          'Updating restarts FlightDirector and stops every flight. They are offered for resume when it reopens.',
        );
        if (ok) quitting = true;
        return ok;
      } finally {
        asking = false;
      }
    });

    // Supervisor: the daemon should only stop when we quit. If it exits on its own, its flights
    // stopped with it; say so and offer a fresh daemon, which offers to resume them.
    const supervise = () => {
      daemon.child.once('exit', async (code: number | null) => {
        if (quitting) return;
        console.error(`daemon exited unexpectedly (code ${code})`);
        showWindow(win);
        // Windows may keep the dialog from taking focus; flash the taskbar button instead.
        win.flashFrame(true);
        const { response } = await dialog.showMessageBox(win, {
          type: 'error',
          buttons: ['Restart', 'Quit'],
          defaultId: 0,
          cancelId: 1,
          title: 'FlightDirector',
          message: 'The FlightDirector daemon stopped unexpectedly.',
          detail: 'Your flights stopped with it. Restart to resume them.',
        });
        win.flashFrame(false);
        if (response !== 0) {
          quitting = true;
          app.quit();
          return;
        }
        try {
          daemon = await startDaemon();
        } catch (err) {
          dialog.showErrorBox('FlightDirector could not restart', String(err));
          quitting = true;
          app.quit();
          return;
        }
        connection.port = daemon.ready.port;
        connection.token = daemon.ready.token;
        supervise();
        win.reload();
      });
    };
    supervise();

    // A second launch (double-clicking the launcher again) shows this window instead.
    app.on('second-instance', () => showWindow(win));
  })
  .catch((err: unknown) => {
    dialog.showErrorBox('FlightDirector could not start', String(err));
    app.quit();
  });
