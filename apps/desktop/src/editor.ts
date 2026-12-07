// Opening a flight's folder in VS Code (#333). Electron main runs one program, VS Code's own
// Code.exe, with the folder as its only argument, never through a shell: the `code` command on
// PATH is a .cmd file, which only cmd.exe can run, and a folder name could hold its metacharacters.
import path from 'node:path';

/**
 * Where VS Code's Code.exe is, or null: beside the `code.cmd` on PATH (it sits in Code.exe's bin
 * folder), else in its per-user or machine-wide install folder. `exists` says whether a file is
 * there; `env` is the process environment.
 */
export async function findVsCode(
  env: Record<string, string | undefined>,
  exists: (file: string) => Promise<boolean>,
): Promise<string | null> {
  const candidates: string[] = [];
  for (const dir of (env.PATH ?? env.Path ?? '').split(path.delimiter)) {
    if (!dir || !path.isAbsolute(dir)) continue;
    if (await exists(path.join(dir, 'code.cmd'))) candidates.push(path.join(dir, '..', 'Code.exe'));
  }
  if (env.LOCALAPPDATA) {
    candidates.push(path.join(env.LOCALAPPDATA, 'Programs', 'Microsoft VS Code', 'Code.exe'));
  }
  if (env.ProgramFiles)
    candidates.push(path.join(env.ProgramFiles, 'Microsoft VS Code', 'Code.exe'));
  for (const exe of candidates) {
    const full = path.resolve(exe);
    if (await exists(full)) return full;
  }
  return null;
}

/** The environment VS Code starts with: ours, without Electron's own variables. */
export function editorEnv(env: Record<string, string | undefined>): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [key, value] of Object.entries(env)) {
    if (value !== undefined && !key.toUpperCase().startsWith('ELECTRON_')) out[key] = value;
  }
  return out;
}
