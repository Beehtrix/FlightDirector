import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { editorEnv, findVsCode } from './editor.js';

const files = (...present: string[]) => {
  const set = new Set(present.map((p) => path.resolve(p)));
  return async (file: string) => set.has(path.resolve(file));
};

describe('findVsCode (#333)', () => {
  const user = path.join('C:', 'Users', 'Jane Doe', 'AppData', 'Local');
  const installed = path.join(user, 'Programs', 'Microsoft VS Code');

  it('finds Code.exe beside the code.cmd on PATH', async () => {
    const bin = path.join(installed, 'bin');
    const env = { PATH: [path.join('C:', 'Windows'), bin].join(path.delimiter) };
    const exists = files(path.join(bin, 'code.cmd'), path.join(installed, 'Code.exe'));
    expect(await findVsCode(env, exists)).toBe(path.join(installed, 'Code.exe'));
  });

  it('falls back to the per-user install folder, and is null when there is none', async () => {
    expect(
      await findVsCode({ LOCALAPPDATA: user, PATH: '' }, files(path.join(installed, 'Code.exe'))),
    ).toBe(path.join(installed, 'Code.exe'));
    expect(await findVsCode({ LOCALAPPDATA: user, PATH: '' }, files())).toBeNull();
  });

  it('ignores a relative PATH entry, which would be read from the current folder', async () => {
    const env = { PATH: `bin${path.delimiter}` };
    expect(await findVsCode(env, files(path.join('bin', 'code.cmd'), 'Code.exe'))).toBeNull();
  });
});

describe('editorEnv', () => {
  it("leaves out Electron's own variables", () => {
    expect(
      editorEnv({
        PATH: 'x',
        ELECTRON_RUN_AS_NODE: '1',
        electron_no_attach_console: '1',
        A: undefined,
      }),
    ).toEqual({ PATH: 'x' });
  });
});
