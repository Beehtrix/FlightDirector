// Updates from a folder of builds (docs/SPEC.md, Updates). `pnpm package` writes the installer and
// update.json (version, file, sha512, size) to release/dist; the installed app reads that folder.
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
