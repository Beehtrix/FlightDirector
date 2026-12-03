import { describe, expect, it, vi } from 'vitest';
import { findTool, gitBashCurl, missingTools, runPreflight } from './preflight.js';

const has =
  (...files: string[]) =>
  (p: string) =>
    files.map((f) => f.toLowerCase()).includes(p.toLowerCase());

const GIT = 'C:\\Program Files\\Git\\cmd';
const BIN = 'C:\\Users\\Jane Doe\\.local\\bin';
const SYS = 'C:\\Windows\\System32';
const env = { Path: `${SYS};${GIT};${BIN}`, PATHEXT: '.COM;.EXE;.BAT;.CMD' };

describe('findTool', () => {
  it('searches PATH with the given extensions on Windows', () => {
    const exists = has(`${GIT}\\git.exe`, `${BIN}\\gh.cmd`);
    expect(findTool('git', '.EXE', env, 'win32', exists)).toBe(`${GIT}\\git.exe`);
    expect(findTool('gh', '.EXE', env, 'win32', exists)).toBeNull();
  });

  it('searches absolute PATH folders elsewhere', () => {
    const posix = { PATH: 'bin:/usr/bin:/opt/my tools' };
    expect(findTool('git', '', posix, 'linux', has('/opt/my tools/git'))).toBe('/opt/my tools/git');
    expect(findTool('git', '', posix, 'linux', has('bin/git'))).toBeNull();
  });
});

describe('missingTools', () => {
  it('finds nothing missing when all four are on PATH', () => {
    const exists = has(
      `${BIN}\\claude.exe`,
      `${GIT}\\git.exe`,
      `${SYS}\\curl.exe`,
      `${BIN}\\gh.exe`,
    );
    expect(missingTools(env, 'win32', exists)).toEqual([]);
  });

  it('names what is missing, in a fixed order', () => {
    expect(missingTools(env, 'win32', has())).toEqual(['claude', 'git', 'curl', 'gh']);
    expect(missingTools({}, 'win32', has())).toEqual(['claude', 'git', 'curl', 'gh']);
    expect(missingTools(env, 'win32', has(`${GIT}\\git.exe`, `${SYS}\\curl.exe`))).toEqual([
      'claude',
      'gh',
    ]);
  });

  it('counts an npm claude.cmd shim, but only an .exe for the programs it runs directly', () => {
    const exists = has(
      `${BIN}\\claude.cmd`,
      `${BIN}\\git.cmd`,
      `${BIN}\\curl.bat`,
      `${BIN}\\gh.cmd`,
    );
    expect(missingTools(env, 'win32', exists)).toEqual(['git', 'curl', 'gh']);
  });

  it('counts the curl Git for Windows brings for Git Bash when none is on PATH', () => {
    expect(gitBashCurl(`${GIT}\\git.exe`)).toBe('C:\\Program Files\\Git\\mingw64\\bin\\curl.exe');
    const exists = has(`${GIT}\\git.exe`, 'C:\\Program Files\\Git\\mingw64\\bin\\curl.exe');
    expect(missingTools(env, 'win32', exists)).toEqual(['claude', 'gh']);
    expect(missingTools(env, 'win32', has(`${GIT}\\git.exe`))).toEqual(['claude', 'curl', 'gh']);
  });

  it('looks up plain names outside Windows', () => {
    const exists = has('/usr/bin/git', '/usr/bin/curl', '/usr/local/bin/claude');
    expect(missingTools({ PATH: '/usr/local/bin:/usr/bin' }, 'linux', exists)).toEqual(['gh']);
  });
});

describe('runPreflight', () => {
  it('reports what the check found', () => {
    expect(runPreflight(() => ['curl'])).toEqual({ missing: ['curl'] });
  });

  it('reports nothing missing when the check itself fails', () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => {});
    expect(
      runPreflight(() => {
        throw new Error('boom');
      }),
    ).toEqual({ missing: [] });
    expect(error).toHaveBeenCalled();
    error.mockRestore();
  });
});
