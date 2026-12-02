import { existsSync } from 'node:fs';
import path from 'node:path';

/** What to hand to node-pty. On Windows a string `args` is appended to the command line verbatim. */
export interface SpawnSpec {
  file: string;
  args: string[] | string;
}

type Env = Record<string, string | undefined>;

/** Case-insensitive env lookup. A copied Windows env keeps keys like `Path`, not `PATH`. */
export function getEnv(env: Env, name: string): string | undefined {
  const upper = name.toUpperCase();
  for (const key of Object.keys(env)) {
    if (key.toUpperCase() === upper) return env[key];
  }
  return undefined;
}

// A drive path (C:\bin) or a UNC path (\\server\share\bin): the same folder whatever the current
// folder is. Not "bin", ".", "\bin", or "C:bin".
const FULL_PATH = /^(?:[a-zA-Z]:[\\/]|[\\/]{2}[^\\/])/;

/**
 * Search PATH the way cmd.exe does: each directory in order, each PATHEXT extension in order.
 * Entries that are not full paths are skipped. cmd.exe reads those against the current folder,
 * which for a flight is its repo: a `claude.cmd` found through "node_modules\.bin" from the
 * daemon's folder would be run from the flight's, a program out of an untrusted repo before
 * Claude's trust prompt.
 */
export function findOnWindowsPath(
  name: string,
  envPath: string,
  pathExt: string,
  exists: (p: string) => boolean,
): string | null {
  const exts = pathExt.split(';').filter(Boolean);
  for (const rawDir of envPath.split(';')) {
    const dir = rawDir.trim().replace(/^"(.*)"$/, '$1');
    if (!FULL_PATH.test(dir)) continue;
    for (const ext of exts) {
      const candidate = path.win32.join(dir, name + ext.toLowerCase());
      if (exists(candidate)) return candidate;
    }
  }
  return null;
}

// cmd.exe metacharacters, escaped with ^. Same set cross-spawn uses.
const CMD_META = /([()\][%!^"`<>&|;, *?])/g;

/** Quote one argument for CreateProcess parsing, then caret-escape it for cmd.exe. */
export function escapeCmdArg(arg: string, doubleEscape: boolean): string {
  let out = arg.replace(/(\\*)"/g, '$1$1\\"');
  out = out.replace(/(\\*)$/, '$1$1');
  out = `"${out}"`;
  out = out.replace(CMD_META, '^$1');
  if (doubleEscape) out = out.replace(CMD_META, '^$1');
  return out;
}

export function escapeCmdCommand(file: string): string {
  return file.replace(CMD_META, '^$1');
}

/**
 * Build the spawn spec for a resolved Windows executable.
 * `.exe` runs directly. A `.cmd`/`.bat` shim must run under cmd.exe; npm shims re-expand `%*`,
 * so arguments are escaped twice.
 */
export function windowsSpawnSpec(resolved: string, args: string[], comSpec: string): SpawnSpec {
  if (!/\.(cmd|bat)$/i.test(resolved)) return { file: resolved, args };
  const line = [escapeCmdCommand(resolved), ...args.map((a) => escapeCmdArg(a, true))].join(' ');
  return { file: comSpec, args: `/d /s /c "${line}"` };
}

// A network folder by its UNC name (\\server\share\repo), or a \\?\ path. Not a mapped drive.
const UNC_PATH = /^[\\/]{2}/;

/**
 * How to start `claude` for a flight in `cwd`. Throws when claude is not on PATH, and when it is a
 * `.cmd`/`.bat` shim and `cwd` is a UNC folder: cmd.exe cannot start in one and falls back to the
 * Windows folder, so claude would run there and not in the flight's folder.
 */
export function resolveClaudeSpawn(
  args: string[],
  cwd?: string,
  env: Env = process.env,
  platform: NodeJS.Platform = process.platform,
  exists: (p: string) => boolean = existsSync,
): SpawnSpec {
  if (platform !== 'win32') return { file: 'claude', args };
  const resolved = findOnWindowsPath(
    'claude',
    getEnv(env, 'PATH') ?? '',
    getEnv(env, 'PATHEXT') ?? '.COM;.EXE;.BAT;.CMD',
    exists,
  );
  if (!resolved) throw new Error('claude was not found on PATH');
  const spec = windowsSpawnSpec(resolved, args, getEnv(env, 'ComSpec') ?? 'cmd.exe');
  if (spec.file !== resolved && cwd !== undefined && UNC_PATH.test(cwd)) {
    throw new Error(
      `claude is installed as ${resolved}, which Windows cannot start in a network folder (${cwd}). Map the share to a drive letter and use that, or install Claude Code's native claude.exe.`,
    );
  }
  return spec;
}
