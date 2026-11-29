import path from 'node:path';

/**
 * Folders to start dev flights in, from FD_DEV_CWD: one or more paths separated by the
 * platform path delimiter (`;` on Windows). Entries are resolved against `fallback` (which also
 * normalizes them) and deduplicated. Unset or blank means one flight in `fallback`.
 */
export function parseDevCwds(
  value: string | undefined,
  fallback: string,
  p: path.PlatformPath = path,
): string[] {
  const cwds = (value ?? '')
    .split(p.delimiter)
    .map((entry) => entry.trim())
    .filter((entry) => entry !== '')
    .map((entry) => p.resolve(fallback, entry));
  return cwds.length === 0 ? [fallback] : [...new Set(cwds)];
}
