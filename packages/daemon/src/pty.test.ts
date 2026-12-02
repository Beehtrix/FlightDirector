import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type pty from 'node-pty';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { hookSettings } from './hook-settings.js';
import { createClaudeSpawner } from './pty.js';

const TOKEN = 'secret-token-0123456789abcdef';
const URL = 'http://127.0.0.1:51234';

let base: string;
let hooksDir: string;
beforeEach(() => {
  base = mkdtempSync(path.join(os.tmpdir(), 'fd pty '));
  hooksDir = path.join(base, 'hook settings');
});
afterEach(() => {
  rmSync(base, { recursive: true, force: true });
});

/** A fake node-pty spawn: records each call and lets the test end the process. */
function fakeSpawn() {
  const calls: { file: string; args: string[] | string; env: Record<string, string> }[] = [];
  let exit: (() => void) | undefined;
  const spawn = ((file: string, args: string[] | string, options: pty.IPtyForkOptions) => {
    calls.push({ file, args, env: options.env as Record<string, string> });
    return {
      pid: 1,
      onData: () => ({ dispose: () => {} }),
      onExit: (fn: () => void) => {
        exit = fn;
        return { dispose: () => {} };
      },
      write: () => {},
      resize: () => {},
      kill: () => {},
    };
  }) as unknown as typeof pty.spawn;
  return { spawn, calls, exit: () => exit?.() };
}

describe('createClaudeSpawner', () => {
  it('writes the hook settings without the token and passes them with --settings', () => {
    const fake = fakeSpawn();
    const spawnClaude = createClaudeSpawner({
      daemonUrl: () => URL,
      hooksDir,
      spawn: fake.spawn,
      resolve: (args) => ({ file: 'claude.exe', args }),
    });
    spawnClaude({
      flightId: 'f-1',
      cwd: base,
      args: ['--model', 'opus'],
      cols: 80,
      rows: 24,
      hookToken: TOKEN,
    });

    const file = path.join(hooksDir, 'f-1.json');
    const text = readFileSync(file, 'utf8');
    expect(JSON.parse(text)).toEqual(hookSettings(`${URL}/hooks/f-1`));
    expect(text).not.toContain(TOKEN);

    const [call] = fake.calls;
    expect(call?.args).toEqual(['--settings', file, '--model', 'opus']);
    expect(call?.env).toMatchObject({
      FD_TOKEN: TOKEN,
      FD_FLIGHT_ID: 'f-1',
      FD_DAEMON_URL: URL,
      // cmd.exe (which runs an npm claude.cmd) must not look for programs in the flight folder.
      NoDefaultCurrentDirectoryInExePath: '1',
    });

    fake.exit();
    expect(existsSync(file)).toBe(false);
  });

  it('writes no settings file when claude is not found', () => {
    const fake = fakeSpawn();
    const spawnClaude = createClaudeSpawner({
      daemonUrl: () => URL,
      hooksDir,
      spawn: fake.spawn,
      resolve: () => {
        throw new Error('claude was not found on PATH');
      },
    });
    const start = () =>
      spawnClaude({ flightId: 'f-1', cwd: base, args: [], cols: 80, rows: 24, hookToken: TOKEN });
    expect(start).toThrow(/not found on PATH/);
    expect(existsSync(path.join(hooksDir, 'f-1.json'))).toBe(false);
    expect(fake.calls).toEqual([]);
  });

  it('clears settings files left by an earlier run', () => {
    mkdirSync(hooksDir, { recursive: true });
    const stale = path.join(hooksDir, 'old-flight.json');
    writeFileSync(stale, '{}');
    createClaudeSpawner({ daemonUrl: () => URL, hooksDir });
    expect(existsSync(stale)).toBe(false);
    expect(existsSync(hooksDir)).toBe(true);
  });
});
