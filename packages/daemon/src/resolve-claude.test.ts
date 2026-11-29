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
    expect(resolveClaudeSpawn(['x'], {}, 'linux')).toEqual({ file: 'claude', args: ['x'] });
  });

  it('throws a clear error when claude is missing on Windows', () => {
    expect(() => resolveClaudeSpawn([], { Path: 'C:\\a' }, 'win32', () => false)).toThrow(
      /not found on PATH/,
    );
  });
});
