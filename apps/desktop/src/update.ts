// Updates from a folder of builds (docs/SPEC.md, Updates). `pnpm package` writes the installer and
// update.json (version, file, sha512, size) to release/dist; the installed app reads that folder.
import { createHash } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { copyFile, mkdtemp, readdir, rm, stat } from 'node:fs/promises';
import path from 'node:path';
import { UpdateManifest } from '@fd/shared';
import { sharedFolderReason } from './acl.js';

/** Negative, zero, or positive as `a` is older than, the same as, or newer than `b`. */
export function compareVersions(a: string, b: string): number {
  const pa = a.split('.').map(Number);
  const pb = b.split('.').map(Number);
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
    const d = (pa[i] ?? 0) - (pb[i] ?? 0);
    if (d !== 0) return d;
  }
  return 0;
}

/** update.json's contents, or null if it is not a valid manifest. */
export function parseManifest(json: string): UpdateManifest | null {
  try {
    return UpdateManifest.parse(JSON.parse(json));
  } catch {
    return null;
  }
}

/** The update to offer: the manifest if it is newer than the running version. */
export function updateFrom(
  current: string,
  manifest: UpdateManifest | null,
): UpdateManifest | null {
  return manifest && compareVersions(manifest.version, current) > 0 ? manifest : null;
}

/**
 * The installer to run: an .exe directly inside the update folder, or null. The name must be a
 * plain file name: no separator, and none of the characters Windows refuses in one. A colon
 * would name a drive ("C:Setup.exe" is not absolute, and resolves into the folder only when the
 * folder is on that drive) or another stream of a file.
 */
export function installerPath(dir: string, file: string): string | null {
  if (!file.toLowerCase().endsWith('.exe')) return null;
  if (path.isAbsolute(file) || /[\\/:*?"<>|]/.test(file)) return null;
  const full = path.resolve(dir, file);
  return path.dirname(full) === path.resolve(dir) ? full : null;
}

/**
 * The installer to run for `update` from folder `dir`, once it is checked: directly inside the
 * folder (checked before anything is read), then its size, then its SHA-512, all as update.json
 * says. Otherwise the reason it must not run.
 */
export async function verifyInstaller(
  dir: string,
  update: UpdateManifest,
): Promise<{ exe: string } | { error: string }> {
  const exe = installerPath(dir, update.file);
  if (!exe) return { error: 'The update names an installer outside its folder.' };
  try {
    if ((await stat(exe)).size !== update.size)
      return { error: 'The installer is not the size its update.json says.' };
    const hash = createHash('sha512');
    await new Promise<void>((resolve, reject) => {
      createReadStream(exe)
        .on('data', (d) => hash.update(d))
        .on('end', resolve)
        .on('error', reject);
    });
    if (hash.digest('hex') !== update.sha512)
      return { error: 'The installer does not match its checksum.' };
  } catch (err) {
    return { error: `Could not read the installer: ${String(err)}` };
  }
  return { exe };
}

/** What the folder for a verified installer copy is named, before mkdtemp's six characters. */
const COPY_PREFIX = 'FlightDirector update ';

/**
 * Remove the installer copies earlier updates left under `tempRoot` (about 100 MB each: the copy
 * has to outlive the app that started it). Only real folders with the copy's name, never a link.
 * One that cannot be removed, such as an installer still running, is left for the next start.
 * Returns how many were removed.
 */
export async function removeOldInstallerCopies(tempRoot: string): Promise<number> {
  const entries = await readdir(tempRoot, { withFileTypes: true }).catch(() => []);
  let removed = 0;
  for (const entry of entries) {
    if (!entry.isDirectory() || !entry.name.startsWith(COPY_PREFIX)) continue;
    await rm(path.join(tempRoot, entry.name), { recursive: true }).then(
      () => removed++,
      () => {},
    );
  }
  return removed;
}

/**
 * Copy the installer into a new folder under `tempRoot` and verify the copy, so the file that
 * runs is the file that was checked: the builds folder (possibly shared) can change afterwards
 * without effect.
 */
export async function copyVerifiedInstaller(
  dir: string,
  update: UpdateManifest,
  tempRoot: string,
): Promise<{ exe: string } | { error: string }> {
  const source = installerPath(dir, update.file);
  if (!source) return { error: 'The update names an installer outside its folder.' };
  const copyDir = await mkdtemp(path.join(tempRoot, COPY_PREFIX));
  let copied: { exe: string } | { error: string };
  try {
    await copyFile(source, path.join(copyDir, update.file));
    copied = await verifyInstaller(copyDir, update);
  } catch (err) {
    copied = { error: `Could not read the installer: ${String(err)}` };
  }
  // A copy that will not run is not left behind: an installer is about 100 MB.
  if ('error' in copied) await rm(copyDir, { recursive: true, force: true }).catch(() => {});
  return copied;
}

/**
 * Why Restart to update must refuse before reading anything, or null: only the installed app
 * installs updates, never a copy run from the repo.
 */
export function installRefusal(canInstall: boolean): string | null {
  return canInstall
    ? null
    : 'Updates install into the installed app, not a copy run from the repo.';
}

/**
 * The check before an install: the installer's size and SHA-512 match update.json, and then no
 * other user can change the builds folder (or those files). Either failing refuses the install.
 */
export async function verifyUpdate(
  dir: string,
  update: UpdateManifest,
  checks: {
    verify?: typeof verifyInstaller;
    shared?: (dir: string, files: string[]) => Promise<string | null>;
  } = {},
): Promise<{ exe: string } | { error: string }> {
  const { verify = verifyInstaller, shared = sharedFolderReason } = checks;
  const checked = await verify(dir, update);
  if ('error' in checked) return checked;
  const reason = await shared(dir, ['update.json', update.file]);
  return reason ? { error: reason } : checked;
}

/**
 * The order of an install: check the installer, ask, copy and check the copy, run it, then quit
 * once it has started. A cancel, a failed (or throwing) copy, or an installer that cannot start
 * leaves the app running as before. Returns the error to show, 'cancelled', or null once it quits.
 */
export async function installUpdate(steps: {
  verify: () => Promise<{ exe: string } | { error: string }>;
  confirm: () => Promise<boolean>;
  copy: () => Promise<{ exe: string } | { error: string }>;
  /** Start the installer; resolves once its process has started, rejects if it cannot start. */
  run: (exe: string) => Promise<void>;
  quit: () => void;
}): Promise<string | null> {
  // Check before asking, so a bad installer is reported without stopping anything.
  const checked = await steps.verify();
  if ('error' in checked) return checked.error;
  if (!(await steps.confirm())) return 'cancelled';
  // Then run a verified private copy, with no wait between its check and its start.
  let verified: { exe: string } | { error: string };
  try {
    verified = await steps.copy();
  } catch (err) {
    return `Could not copy the installer: ${String(err)}`;
  }
  if ('error' in verified) return verified.error;
  // Quit only once the installer is running: if it cannot start (blocked or quarantined), the
  // app stays open with its flights and says why.
  try {
    await steps.run(verified.exe);
  } catch (err) {
    return `Could not start the installer: ${String(err)}`;
  }
  steps.quit();
  return null;
}
