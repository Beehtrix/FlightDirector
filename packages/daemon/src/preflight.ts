// Preflight (docs/SPEC.md, Hook wiring): which of the programs FlightDirector needs are missing,
// looked for once when the daemon starts. Nothing is run: each is looked up on PATH.
import { existsSync } from 'node:fs';
import path from 'node:path';
import type { Preflight, ToolName } from '@fd/shared';
import { findOnWindowsPath, getEnv } from './resolve-claude.js';

type Env = Record<string, string | undefined>;

/** Where `name` is on PATH, or null. On Windows `pathExt` lists the extensions to try. */
export function findTool(
  name: string,
  pathExt: string,
  env: Env,
  platform: NodeJS.Platform,
  exists: (p: string) => boolean,
): string | null {
  const envPath = getEnv(env, 'PATH') ?? '';
  if (platform === 'win32') return findOnWindowsPath(name, envPath, pathExt, exists);
  for (const dir of envPath.split(':')) {
    if (!dir.startsWith('/')) continue;
    const candidate = path.posix.join(dir, name);
    if (exists(candidate)) return candidate;
  }
  return null;
}

/**
 * The curl that Git for Windows brings for Git Bash, where Claude Code runs the SessionStart hook:
 * there even when no curl is on PATH. `git` is the git.exe found on PATH (in Git\cmd or Git\bin).
 */
export function gitBashCurl(git: string): string {
  return path.win32.join(path.win32.dirname(git), '..', 'mingw64', 'bin', 'curl.exe');
}

/**
 * The programs not found, in a fixed order. `claude` is looked up the way a flight starts it
 * (any PATHEXT extension); the others are run directly, so only an .exe counts on Windows.
 */
export function missingTools(
  env: Env = process.env,
  platform: NodeJS.Platform = process.platform,
  exists: (p: string) => boolean = existsSync,
): ToolName[] {
  const find = (name: string, pathExt = '.EXE') => findTool(name, pathExt, env, platform, exists);
  const claude = find('claude', getEnv(env, 'PATHEXT') ?? '.COM;.EXE;.BAT;.CMD');
  const git = find('git');
  const curl =
    find('curl') !== null || (platform === 'win32' && git !== null && exists(gitBashCurl(git)));
  const missing: ToolName[] = [];
  if (!claude) missing.push('claude');
  if (!git) missing.push('git');
  if (!curl) missing.push('curl');
  if (!find('gh')) missing.push('gh');
  return missing;
}

/** The preflight for this run. A check that fails reports nothing missing: it must never stop the daemon. */
export function runPreflight(check: () => ToolName[] = missingTools): Preflight {
  try {
    return { missing: check() };
  } catch (err) {
    console.error('daemon: the preflight check failed:', err);
    return { missing: [] };
  }
}
