// Electron main: starts the daemon, opens the board, and wires the tray, Houston, hotkeys,
// pop-outs, updates, Close vs Quit, and the daemon supervisor (docs/SPEC.md, Architecture).
import { spawn } from 'node:child_process';
import { stat } from 'node:fs/promises';
import path from 'node:path';
import type { DaemonConnection } from '@fd/shared';
import { app, BrowserWindow, dialog, ipcMain, screen, shell } from 'electron';
import {
  allowedExternalUrl,
  devProfileFolder,
  fromWindow,
  mayGetConnection,
  shouldReloadAfterCrash,
  stopQuestion,
  unsavedCount,
} from './checks.js';
import { DaemonLog } from './daemon-log.js';
import { daemonFlights, startDaemon } from './daemon-process.js';
import { parseDevCwds } from './dev-cwds.js';
import { editorEnv, findVsCode } from './editor.js';
import { registerHotkeys } from './global-hotkeys.js';
import { flightFolder, openFlightFolder, openLegal } from './open-actions.js';
import { startPopouts } from './popouts.js';
import { onDaemonClosed } from './supervise.js';
import { createTray, startHouston } from './tray.js';
import { startUpdates } from './updater.js';
import { onScreen, readWindowState, writeWindowState } from './window-state.js';
import { createWindow, installMenu, installPermissions, showWindow } from './windows.js';

// Toasts need an app identity on Windows. Unpackaged, Electron's own exe stands in for it.
// Installed, it matches the installer's appId (scripts/electron-builder.json), which Windows ties
// to the Start menu shortcut.
app.setAppUserModelId(app.isPackaged ? 'com.flightdirector.app' : process.execPath);

// FD_PROFILE=dev (dev builds only): its own data folder, so it runs beside the installed app.
const profile = devProfileFolder(process.env.FD_PROFILE, app.isPackaged);
if (profile) app.setPath('userData', path.join(app.getPath('appData'), profile));

if (!app.requestSingleInstanceLock()) {
  if (!app.isPackaged) {
    console.error(
      'Another FlightDirector with the same data folder is running (the installed app?), so this one exits and shows that one. Set FD_PROFILE=dev to run beside it.',
    );
  }
  app.exit(0);
}

app
  .whenReady()
  .then(async () => {
    // The daemon's stderr, since the installed app has no console (docs/SPEC.md, Lifecycle).
    const logsDir = path.join(app.getPath('userData'), 'logs');
    const log = new DaemonLog(logsDir);
    let daemon = await startDaemon(log);
    // Updated in place when the daemon is restarted; the renderer reads it on every load.
    const connection: DaemonConnection = {
      port: daemon.ready.port,
      token: daemon.ready.token,
      devCwds: parseDevCwds(process.env.FD_DEV_CWD, process.cwd()),
    };
    // The token unlocks every flight, so only the app's own windows (the board and pop-outs, which
    // never navigate away from the UI) get it, and never a frame inside them.
    ipcMain.handle('fd:connection', (event) =>
      mayGetConnection(event, BrowserWindow.fromWebContents(event.sender) !== null)
        ? connection
        : null,
    );

    // Quit ends this process, and closing the daemon's stdin makes it stop every flight. That
    // also happens if this process dies.
    app.on('will-quit', () => daemon.child.stdin.end());

    installMenu();
    installPermissions();
    // The board and pop-outs reopen where they were, if that is still on a display.
    const stateFile = path.join(app.getPath('userData'), 'window-state.json');
    const windowState = readWindowState(stateFile);
    const workAreas = () => screen.getAllDisplays().map((d) => d.workArea);
    const boardBounds = onScreen(windowState.board?.bounds, workAreas());
    const win = createWindow('', boardBounds);
    if (boardBounds && windowState.board?.maximized) win.maximize();
    let boardTimer: ReturnType<typeof setTimeout> | undefined;
    const rememberBoard = () => {
      clearTimeout(boardTimer);
      boardTimer = setTimeout(() => {
        // Quit can destroy the window before this runs, and a destroyed window throws.
        if (win.isDestroyed()) return;
        windowState.board = { bounds: win.getNormalBounds(), maximized: win.isMaximized() };
        writeWindowState(stateFile, windowState);
      }, 500);
    };
    win.on('resize', rememberBoard);
    win.on('move', rememberBoard);
    win.on('maximize', rememberBoard);
    win.on('unmaximize', rememberBoard);
    // The folder for a new flight, asked for by the board only. Only the path the user picked
    // goes back to the renderer.
    ipcMain.handle('fd:pick-folder', async (event) => {
      if (!fromWindow(event, win.webContents)) return null;
      const options = { title: 'Start a flight in...', properties: ['openDirectory' as const] };
      const result = await dialog.showOpenDialog(win, options);
      return result.canceled ? null : (result.filePaths[0] ?? null);
    });
    // Folders for a launch: several at once. Only the picked paths go back to the renderer.
    ipcMain.handle('fd:pick-folders', async (event) => {
      if (!fromWindow(event, win.webContents)) return [];
      const options = {
        title: 'Add folders to the launch',
        properties: ['openDirectory' as const, 'multiSelections' as const],
      };
      const result = await dialog.showOpenDialog(win, options);
      return result.canceled ? [] : result.filePaths;
    });

    // Close hides the window; flights keep running. Only Quit stops them (docs/SPEC.md, Lifecycle).
    // Never quit just because no window is open; app.quit() still quits.
    app.on('window-all-closed', () => {});
    // While the board is hidden its tiles detach, so the renderer stops parsing every flight's
    // output; shown again, they reattach from the daemon's snapshot.
    win.on('hide', () => win.webContents.send('fd:board-hidden', true));
    win.on('show', () => win.webContents.send('fd:board-hidden', false));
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

    // File tabs with unsaved edits, as the board reports them: Quit, Update, and a daemon restart
    // close the board and would drop those edits.
    let unsaved = 0;
    ipcMain.on('fd:unsaved', (event, raw: unknown) => {
      if (!fromWindow(event, win.webContents)) return;
      const n = unsavedCount(raw);
      if (n !== null) unsaved = n;
    });
    const unsavedNote = () => (unsaved > 0 ? `\n\nUnsaved changes in the editor are lost.` : '');

    // A board whose renderer crashed is a blank window with the flights still running behind it.
    // Reload it: it reconnects and reattaches from the daemon's state. Its unsaved edits are gone.
    const crashReloads: number[] = [];
    win.webContents.on('render-process-gone', (_event, details) => {
      if (quitting || win.isDestroyed()) return;
      const now = Date.now();
      const reload = shouldReloadAfterCrash(details.reason, crashReloads, now);
      log.write(
        `board renderer gone (${details.reason}); ${reload ? 'reloading' : 'not reloading'}\n`,
      );
      if (!reload) return;
      crashReloads.push(now);
      unsaved = 0;
      win.reload();
    });

    let asking = false;
    /**
     * True unless a flight is working or a file has unsaved edits and the user cancels. `action`
     * names the button.
     */
    const confirmStop = async (action: string, detail: string): Promise<boolean> => {
      const flights = await daemonFlights(connection);
      const working = flights?.filter((f) => f.status === 'working').length ?? 0;
      const message = stopQuestion(working, unsaved);
      if (!message) return true;
      // Quit from the tray can come while the board is hidden, and a dialog on a hidden window
      // may never be seen. Show the board first, as the daemon restart dialog does.
      showWindow(win);
      const { response } = await dialog.showMessageBox(win, {
        type: 'question',
        buttons: [action, 'Cancel'],
        defaultId: 1,
        cancelId: 1,
        title: 'FlightDirector',
        message,
        detail: `${detail}${unsavedNote()}`,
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
        await flushCloses();
        quitting = true;
        app.quit();
      } finally {
        asking = false;
      }
    };
    // The board sends the closes still waiting on Undo, so a flight closed just before Quit is
    // not offered for resume. Up to two seconds: a page that does not answer does not hold Quit.
    const flushCloses = () =>
      new Promise<void>((resolve) => {
        if (win.isDestroyed()) {
          resolve();
          return;
        }
        const finish = () => {
          clearTimeout(timer);
          ipcMain.off('fd:closes-flushed', answered);
          resolve();
        };
        const answered = (event: Electron.IpcMainEvent) => {
          if (fromWindow(event, win.webContents)) finish();
        };
        const timer = setTimeout(finish, 2000);
        ipcMain.on('fd:closes-flushed', answered);
        win.webContents.send('fd:flush-closes');
      });
    // Links out from the page. Only GitHub https URLs, plus the one fixed donation link matched
    // exactly, so a page can never make the app open an arbitrary program, file, or site.
    ipcMain.on('fd:open-external', (event, raw: unknown) => {
      if (!fromWindow(event, win.webContents)) return;
      const url = allowedExternalUrl(raw);
      if (url) void shell.openExternal(url);
    });
    ipcMain.on('fd:quit', (event) => {
      if (fromWindow(event, win.webContents)) void requestQuit();
    });
    // The logs folder, from Settings. Main builds the path; the page never sends one.
    ipcMain.on('fd:open-logs', (event) => {
      if (fromWindow(event, win.webContents)) void shell.openPath(logsDir);
    });
    // The licence or the third-party notices, from Settings, About (open-actions.ts). Resolves to
    // whether it opened.
    const opener = { stat, openPath: (p: string) => shell.openPath(p) };
    ipcMain.handle('fd:open-legal', (event, raw: unknown) =>
      fromWindow(event, win.webContents) ? openLegal(raw, app.getAppPath(), opener) : false,
    );
    // A flight's folder in Explorer. The page sends a flight id, never a path: main opens only
    // the folder the daemon reports for that flight (open-actions.ts).
    ipcMain.on('fd:open-flight-folder', (event, raw: unknown) => {
      if (!fromWindow(event, win.webContents)) return;
      void openFlightFolder(raw, () => daemonFlights(connection), opener);
    });
    // The same folder in VS Code (#333): its Code.exe, found once, with the folder as its only
    // argument and no shell. The page learns only whether VS Code is there.
    const vsCode = findVsCode(process.env, (file) =>
      stat(file).then(
        (s) => s.isFile(),
        () => false,
      ),
    );
    ipcMain.handle('fd:has-editor', async (event) =>
      fromWindow(event, win.webContents) ? (await vsCode) !== null : false,
    );
    ipcMain.on('fd:open-in-editor', async (event, raw: unknown) => {
      if (!fromWindow(event, win.webContents)) return;
      const exe = await vsCode;
      const folder = exe ? await flightFolder(raw, () => daemonFlights(connection), opener) : null;
      if (!exe || !folder) return;
      spawn(exe, [folder], { detached: true, stdio: 'ignore', env: editorEnv(process.env) })
        .on('error', (err) => console.error('could not start VS Code:', err))
        .unref();
    });

    const tray = createTray(win, () => void requestQuit());
    registerHotkeys(win);
    startHouston(win, tray);
    const popouts = startPopouts(win, {
      bounds: () => onScreen(windowState.popout, workAreas()),
      remember: (bounds) => {
        windowState.popout = bounds;
        writeWindowState(stateFile, windowState);
      },
    });
    startUpdates(
      win,
      async () => {
        if (asking) return false;
        asking = true;
        try {
          return await confirmStop(
            'Update',
            'Updating restarts FlightDirector and stops every flight. They are offered for resume when it reopens.',
          );
        } finally {
          asking = false;
        }
      },
      // Only once the installer is running, so a failed install leaves Close hiding the window.
      () => {
        quitting = true;
        app.quit();
      },
    );

    // Supervisor: the daemon should only stop when we quit. If it exits on its own, its flights
    // stopped with it; say so and offer a fresh daemon, which offers to resume them. 'close'
    // rather than 'exit', so its last stderr is in the log before the dialog shows it.
    const supervise = (watched: typeof daemon) => {
      watched.child.once('close', (code: number | null) =>
        onDaemonClosed({
          quitting: () => quitting,
          askRestart: async () => {
            log.write(`daemon exited unexpectedly (code ${code})\n`);
            const why = `Last lines of ${log.file}:\n${log.tail(8)}`;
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
              detail: `Your flights stopped with it. Restart to resume them.${
                unsaved > 0
                  ? ' Restarting reloads the board, so unsaved changes in the editor are lost.'
                  : ''
              }\n\n${why}`,
            });
            win.flashFrame(false);
            return response === 0;
          },
          start: () => startDaemon(log),
          use: (next) => {
            daemon = next;
            connection.port = next.ready.port;
            connection.token = next.ready.token;
          },
          rearm: supervise,
          reload: () => {
            popouts.closeAll();
            win.reload();
          },
          failed: (err) => dialog.showErrorBox('FlightDirector could not restart', String(err)),
          quit: () => {
            quitting = true;
            app.quit();
          },
        }),
      );
    };
    supervise(daemon);

    // A second launch (double-clicking the launcher again) shows this window instead.
    app.on('second-instance', () => showWindow(win));
  })
  .catch((err: unknown) => {
    dialog.showErrorBox('FlightDirector could not start', String(err));
    // Not app.quit(): if the board window already exists, its close handler would hide it
    // instead, and the app would stay running with no window and no tray. Exiting also closes
    // the daemon's stdin, which stops it.
    app.exit(1);
  });
