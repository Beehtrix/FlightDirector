import { spawn } from 'node:child_process';
import type { UpdateManifest, UpdateStatus } from '@fd/shared';
import { app, type BrowserWindow, ipcMain } from 'electron';
import { fromWindow } from './checks.js';
import { downloadInstaller, ghProblem, latestRelease, runGh, UPDATE_REPO } from './github.js';
import { installRefusal, installUpdate, removeOldInstallerCopies, updateFrom } from './update.js';

/** How often the app looks for a new release while it runs, besides at start and Check now. */
const CHECK_EVERY_MS = 60 * 60 * 1000;

/**
 * In-app updates from this repo's GitHub Releases (docs/SPEC.md, Updates). Each release carries
 * the installer and update.json from `pnpm package`. The app looks at start, every hour, and on
 * Check now. Installing downloads the release's installer into a new private folder under temp,
 * checks its size and SHA-512 against update.json, runs it silently with --force-run (it reopens
 * the app), and quits. `confirmUpdate` only asks; `quit` commits to quitting, and is called only
 * once the installer is running.
 */
export function startUpdates(
  board: BrowserWindow,
  confirmUpdate: () => Promise<boolean>,
  quit: () => void,
): void {
  let release: { tag: string; manifest: UpdateManifest } | null = null;
  let status: UpdateStatus = {
    current: app.getVersion(),
    source: `GitHub Releases (${UPDATE_REPO})`,
    available: null,
    canInstall: app.isPackaged,
    error: null,
  };

  const check = async (): Promise<UpdateStatus> => {
    let error: string | null = null;
    try {
      release = await latestRelease(runGh);
    } catch (err) {
      release = null;
      error = ghProblem(err);
    }
    const available = release ? updateFrom(app.getVersion(), release.manifest) : null;
    status = { ...status, available, error };
    if (!board.isDestroyed()) board.webContents.send('fd:update-status', status);
    return status;
  };

  // The installer an earlier update downloaded is still in temp: it could not remove itself.
  // Only the installed app makes them, so only it clears them.
  if (app.isPackaged) void removeOldInstallerCopies(app.getPath('temp'));

  void check();
  const timer = setInterval(() => void check(), CHECK_EVERY_MS);
  timer.unref();

  const fromBoard = (event: Electron.IpcMainInvokeEvent) => fromWindow(event, board.webContents);

  ipcMain.handle('fd:get-update-status', (event) => (fromBoard(event) ? check() : null));

  ipcMain.handle('fd:install-update', async (event) => {
    if (!fromBoard(event)) return 'not allowed';
    // Before anything is read: only the installed app installs updates.
    const refused = installRefusal(status.canInstall);
    if (refused) return refused;
    let chosen: { tag: string; manifest: UpdateManifest } | null = null;
    return installUpdate({
      // A fresh look at the newest release, so what is installed is what it says now.
      check: async () => {
        const now = await check();
        if (now.error) return now.error;
        chosen = now.available && release ? release : null;
        return chosen ? null : 'No update is available.';
      },
      confirm: confirmUpdate,
      download: async () =>
        chosen
          ? downloadInstaller(runGh, chosen.tag, chosen.manifest, app.getPath('temp'))
          : { error: 'No update is available.' },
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
