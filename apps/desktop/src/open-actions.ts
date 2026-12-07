// What Electron main opens for the page through the OS (Settings, About; a flight's row): kept
// apart from the IPC wiring, with the file system and the shell passed in, so each guard is tested.
import path from 'node:path';
import { isPopoutId, legalFileName } from './checks.js';

/** What opening needs from Node and Electron: a stat, and shell.openPath ('' when it opened). */
export interface OpenDeps {
  stat: (p: string) => Promise<{ isFile(): boolean; isDirectory(): boolean }>;
  openPath: (p: string) => Promise<string>;
}

/** What a path is: a folder, a file, or nothing (gone, or unreadable). */
async function kind(deps: OpenDeps, p: string): Promise<'dir' | 'file' | null> {
  try {
    const s = await deps.stat(p);
    return s.isDirectory() ? 'dir' : s.isFile() ? 'file' : null;
  } catch {
    return null;
  }
}

/**
 * The folder of the flight `raw` names, as the daemon reports it, or null. The page sends a
 * flight id, never a path. Only an absolute folder that is still there: asked to open a path
 * that is gone, Windows tries the name with each program extension, so a removed worktree "x"
 * beside an "x.cmd" would run that file instead.
 */
export async function flightFolder(
  raw: unknown,
  flights: () => Promise<readonly { id: string; cwd: string }[] | null>,
  deps: OpenDeps,
): Promise<string | null> {
  if (!isPopoutId(raw)) return null;
  const flight = (await flights())?.find((f) => f.id === raw);
  if (!flight || !path.isAbsolute(flight.cwd)) return null;
  return (await kind(deps, flight.cwd)) === 'dir' ? flight.cwd : null;
}

/** Open a flight's folder in Explorer; whether it opened. */
export async function openFlightFolder(
  raw: unknown,
  flights: () => Promise<readonly { id: string; cwd: string }[] | null>,
  deps: OpenDeps,
): Promise<boolean> {
  const folder = await flightFolder(raw, flights, deps);
  return folder !== null && (await deps.openPath(folder)) === '';
}

/**
 * Open the licence or the third-party notices: the page names one of two fixed files, opened from
 * the app's own folder, where pnpm package puts them, and only if it is there (a dev build has
 * neither). Whether it opened.
 */
export async function openLegal(raw: unknown, appPath: string, deps: OpenDeps): Promise<boolean> {
  const name = legalFileName(raw);
  if (!name) return false;
  const file = path.join(appPath, name);
  if ((await kind(deps, file)) !== 'file') return false;
  return (await deps.openPath(file)) === '';
}
