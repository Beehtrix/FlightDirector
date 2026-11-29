import path from 'node:path';

/**
 * Folders to start dev flights in, from FD_DEV_CWD: zero or more paths separated by the platform
 * path delimiter (`;` on Windows). Entries are resolved against `base` (which also normalizes
 * them) and deduplicated. Unset or blank means no dev flights.
 */
export function parseDevCwds(
  value: string | undefined,
  base: string,
  p: path.PlatformPath = path,
): string[] {
  const cwds = (value ?? '')
    .split(p.delimiter)
    .map((entry) => entry.trim())
    .filter((entry) => entry !== '')
    .map((entry) => p.resolve(base, entry));
  return [...new Set(cwds)];
}
