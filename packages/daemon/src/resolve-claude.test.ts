import { describe, expect, it } from 'vitest';
import {
  escapeCmdArg,
  findOnWindowsPath,
  getEnv,
  resolveClaudeSpawn,
  windowsSpawnSpec,
} from './resolve-claude.js';

const PATHEXT = '.COM;.EXE;.BAT;.CMD';
const has =
  (...files: string[]) =>
  (p: string) =>
    files.map((f) => f.toLowerCase()).includes(p.toLowerCase());

describe('getEnv', () => {
  it('matches keys case-insensitively', () => {
    expect(getEnv({ Path: 'C:\\bin' }, 'PATH')).toBe('C:\\bin');
    expect(getEnv({}, 'PATH')).toBeUndefined();
  });
});

describe('findOnWindowsPath', () => {
  it('finds claude.exe in a directory with spaces', () => {
    const dir = 'C:\\Users\\Jane Doe\\.local\\bin';
    const found = findOnWindowsPath(
      'claude',
      `C:\\Windows;${dir}`,
      PATHEXT,
      has(`${dir}\\claude.exe`),
    );
    expect(found).toBe(`${dir}\\claude.exe`);
  });

  it('finds an npm claude.cmd shim on another drive', () => {
    const found = findOnWindowsPath(
      'claude',
      'D:\\npm global',
      PATHEXT,
      has('D:\\npm global\\claude.cmd'),
    );
    expect(found).toBe('D:\\npm global\\claude.cmd');
  });

  it('prefers earlier PATH entries, then PATHEXT order within a directory', () => {
    const exists = has('C:\\a\\claude.cmd', 'C:\\b\\claude.exe', 'C:\\a\\claude.exe');
    expect(findOnWindowsPath('claude', 'C:\\a;C:\\b', PATHEXT, exists)).toBe('C:\\a\\claude.exe');
    expect(findOnWindowsPath('claude', 'C:\\b;C:\\a', PATHEXT, exists)).toBe('C:\\b\\claude.exe');
  });

  it('handles quoted and empty PATH entries', () => {
    const exists = has('C:\\Program Files\\x\\claude.exe');
    expect(findOnWindowsPath('claude', ';"C:\\Program Files\\x";', PATHEXT, exists)).toBe(
      'C:\\Program Files\\x\\claude.exe',
    );
  });

  it('skips PATH entries that are not full paths', () => {
    // A relative entry means "under the current folder", and a claude.cmd found through one is
    // run by cmd.exe from the flight's folder: a program out of the repo, before Claude's trust
    // prompt. Only a drive or UNC path names one place for the daemon and the flight alike.
    const exists = has(
      'claude.cmd',
      'node_modules\\.bin\\claude.cmd',
      '\\tools\\claude.cmd',
      'C:tools\\claude.cmd',
      '%USERPROFILE%\\bin\\claude.cmd',
      'D:\\npm\\claude.cmd',
      '\\\\server\\share\\bin\\claude.exe',
    );
    const relative = '.;node_modules\\.bin;\\tools;C:tools;%USERPROFILE%\\bin';
    expect(findOnWindowsPath('claude', relative, PATHEXT, exists)).toBeNull();
    expect(findOnWindowsPath('claude', `${relative};D:\\npm`, PATHEXT, exists)).toBe(
      'D:\\npm\\claude.cmd',
    );
    expect(findOnWindowsPath('claude', '\\\\server\\share\\bin', PATHEXT, exists)).toBe(
      '\\\\server\\share\\bin\\claude.exe',
    );
  });

  it('returns null when not found', () => {
    expect(findOnWindowsPath('claude', 'C:\\a', PATHEXT, () => false)).toBeNull();
  });
});

describe('escapeCmdArg', () => {
  it('quotes and caret-escapes cmd metacharacters', () => {
    expect(escapeCmdArg('a b', false)).toBe('^"a^ b^"');
    expect(escapeCmdArg('x&y', false)).toBe('^"x^&y^"');
  });

  it('escapes embedded quotes and trailing backslashes for CreateProcess', () => {
    expect(escapeCmdArg('say "hi"', false)).toBe('^"say^ \\^"hi\\^"^"');
    expect(escapeCmdArg('C:\\dir\\', false)).toBe('^"C:\\dir\\\\^"');
  });

  it('double-escapes for shims that re-expand %*', () => {
    expect(escapeCmdArg('%PATH%', true)).toBe('^^^"^^^%PATH^^^%^^^"');
  });
});

describe('windowsSpawnSpec', () => {
  it('runs an exe directly with an argument array', () => {
    expect(windowsSpawnSpec('C:\\x\\claude.exe', ['--help'], 'cmd.exe')).toEqual({
      file: 'C:\\x\\claude.exe',
      args: ['--help'],
    });
  });

  it('runs a cmd shim through cmd.exe with an escaped command line', () => {
    const spec = windowsSpawnSpec('C:\\npm dir\\claude.cmd', ['-p', 'a b'], 'C:\\Windows\\cmd.exe');
    expect(spec.file).toBe('C:\\Windows\\cmd.exe');
    expect(spec.args).toBe('/d /s /c "C:\\npm^ dir\\claude.cmd ^^^"-p^^^" ^^^"a^^^ b^^^""');
  });
});

describe('resolveClaudeSpawn', () => {
  it('uses plain claude off Windows', () => {
    expect(resolveClaudeSpawn(['x'], '/repo', {}, 'linux')).toEqual({
      file: 'claude',
      args: ['x'],
    });
  });

  it('throws a clear error when claude is missing on Windows', () => {
    expect(() =>
      resolveClaudeSpawn([], 'C:\\repo', { Path: 'C:\\a' }, 'win32', () => false),
    ).toThrow(/not found on PATH/);
  });

  describe('in a network folder', () => {
    const env = { Path: 'C:\\npm dir;C:\\bin', PATHEXT: '.EXE;.CMD', ComSpec: 'C:\\cmd.exe' };
    const only = (file: string) => (p: string) => p === file;
    const cmd = only('C:\\npm dir\\claude.cmd');
    const unc = '\\\\nas\\My Share\\repo';

    it('refuses a claude.cmd, which cmd.exe would start in the Windows folder', () => {
      expect(() => resolveClaudeSpawn([], unc, env, 'win32', cmd)).toThrow(
        /C:\\npm dir\\claude\.cmd.*network folder \(\\\\nas\\My Share\\repo\).*drive letter/,
      );
      expect(() => resolveClaudeSpawn([], '//nas/share', env, 'win32', cmd)).toThrow(/network/);
    });

    it('starts a claude.cmd on a drive, mapped or not, and a claude.exe anywhere', () => {
      expect(resolveClaudeSpawn([], 'Z:\\repo', env, 'win32', cmd).file).toBe('C:\\cmd.exe');
      expect(resolveClaudeSpawn([], undefined, env, 'win32', cmd).file).toBe('C:\\cmd.exe');
      const exe = only('C:\\bin\\claude.exe');
      expect(resolveClaudeSpawn(['x'], unc, env, 'win32', exe)).toEqual({
        file: 'C:\\bin\\claude.exe',
        args: ['x'],
      });
    });
  });
});
