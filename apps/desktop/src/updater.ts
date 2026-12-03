import { spawn } from 'node:child_process';
import { existsSync, type FSWatcher, watch as fsWatch } from 'node:fs';
import { readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import type { UpdateStatus } from '@fd/shared';
import { app, type BrowserWindow, dialog, ipcMain } from 'electron';
import { sharedFolderReason } from './acl.js';
import { fromWindow } from './checks.js';
import {
  copyVerifiedInstaller,
  installRefusal,
  installUpdate,
  parseManifest,
  removeOldInstallerCopies,
  updateFrom,
  verifyUpdate,
} from './update.js';
import { here } from './windows.js';

/**
 * In-app updates from a folder of builds (docs/SPEC.md, Updates). `pnpm package` writes the
 * installer and update.json there. The folder is the user's choice (saved in userData, set only
 * through a folder picker, never by the page) or else the one recorded at build time in
 * build-info.json. Installing verifies the installer's size and SHA-512, refuses a folder other
 * users can change (they could supply both the installer and its checksum), runs it silently with
 * --force-run (it reopens the app), and quits. `confirmUpdate` only asks; `quit` commits to
 * quitting, and is called only once the installer is running.
 */
export function startUpdates(
  board: BrowserWindow,
  confirmUpdate: () => Promise<boolean>,
  quit: () => void,
): void {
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

  // The installer copy of an earlier update is still in temp: it could not remove itself. Only
  // the installed app makes them, so only it clears them (a dev build beside it never touches a
  // copy it is about to run).
  if (app.isPackaged) void removeOldInstallerCopies(app.getPath('temp'));

  void readSource().then((s) => {
    source = s;
    watchSource();
    void check();
  });

  const fromBoard = (event: Electron.IpcMainInvokeEvent) => fromWindow(event, board.webContents);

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
    // Before check(), so a copy run from the repo never reads update.json to install.
    const refused = installRefusal(status.canInstall);
    if (refused) return refused;
    // Who can change the folder is checked before update.json is read to install, and again,
    // with the installer, before it runs (verifyUpdate).
    const src = source;
    if (!src) return 'No update is available.';
    const shared = await sharedFolderReason(src, ['update.json']);
    if (shared) return shared;
    const update = (await check()).available;
    if (!update || source !== src) return 'No update is available.';
    return installUpdate({
      verify: () => verifyUpdate(src, update),
      confirm: confirmUpdate,
      copy: () => copyVerifiedInstaller(src, update, app.getPath('temp')),
      // Silent install, then the installer reopens the app (--force-run). Detached, so it
      // outlives us. Resolves once the process has started; a failure to start rejects.
      run: (exe) =>
        new Promise<void>((resolve, reject) => {
          const child = spawn(exe, ['/S', '--force-run'], {
            detached: true,
            stdio: 'ignore',
            windowsHide: true,
          });
          child.once('error', reject);
          child.once('spawn', () => {
            child.unref();
            resolve();
          });
        }),
      quit,
    });
  });
}
