// Updates from a folder of builds (docs/SPEC.md, Updates). `pnpm package` writes the installer and
// update.json (version, file, sha512, size) to release/dist; the installed app reads that folder.
import { createHash } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { copyFile, mkdtemp, stat } from 'node:fs/promises';
import path from 'node:path';
import { UpdateManifest } from '@fd/shared';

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

/** The installer to run: an .exe directly inside the update folder, or null. */
export function installerPath(dir: string, file: string): string | null {
  if (!file.toLowerCase().endsWith('.exe')) return null;
  if (path.isAbsolute(file) || /[\\/]/.test(file)) return null;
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
  const copyDir = await mkdtemp(path.join(tempRoot, 'FlightDirector update '));
  try {
    await copyFile(source, path.join(copyDir, update.file));
  } catch (err) {
    return { error: `Could not read the installer: ${String(err)}` };
  }
  return verifyInstaller(copyDir, update);
}
