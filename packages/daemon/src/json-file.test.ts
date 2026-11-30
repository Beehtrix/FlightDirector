import { mkdir, mkdtemp, readdir, readFile, rename, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { JsonFileWriter, type Rename } from './json-file.js';

let dir: string;
beforeEach(async () => {
  dir = await mkdtemp(path.join(os.tmpdir(), 'fd json file '));
});
afterEach(async () => {
  await rm(dir, { recursive: true, force: true });
});

describe('JsonFileWriter', () => {
  it('ends overlapping writes with the last value on disk and no temp file left', async () => {
    const file = path.join(dir, 'data.json');
    const writer = new JsonFileWriter(file);
    await Promise.all([writer.write({ n: 1 }), writer.write({ n: 2 }), writer.write({ n: 3 })]);
    expect(JSON.parse(await readFile(file, 'utf8'))).toEqual({ n: 3 });
    expect(await readdir(dir)).toEqual(['data.json']);
  });

  it('rejects a failing write without breaking the writes after it', async () => {
    const sub = path.join(dir, 'later');
    const file = path.join(sub, 'data.json');
    const writer = new JsonFileWriter(file);
    // The folder does not exist yet, so this write fails.
    await expect(writer.write({ n: 1 })).rejects.toThrow();
    await expect(writer.settled()).resolves.toBeUndefined();
    await mkdir(sub);
    await writer.write({ n: 2 });
    expect(JSON.parse(await readFile(file, 'utf8'))).toEqual({ n: 2 });
  });
});

describe('JsonFileWriter on a busy file', () => {
  /** A rename that fails with `codes` in turn, then renames for real. Counts its calls. */
  function failing(...codes: string[]) {
    const calls = { n: 0 };
    const move: Rename = async (from, to) => {
      const code = codes[calls.n++];
      if (code) throw Object.assign(new Error(code), { code });
      await rename(from, to);
    };
    return { move, calls };
  }

  it('tries the rename again while Windows reports the target busy', async () => {
    const file = path.join(dir, 'data.json');
    const { move, calls } = failing('EBUSY', 'EBUSY');
    await new JsonFileWriter(file, move).write({ n: 1 });
    expect(calls.n).toBe(3);
    expect(JSON.parse(await readFile(file, 'utf8'))).toEqual({ n: 1 });
  });

  it('gives up after five busy tries, and at once on any other error', async () => {
    const file = path.join(dir, 'data.json');
    const busy = failing(...Array(10).fill('EPERM'));
    await expect(new JsonFileWriter(file, busy.move).write({ n: 1 })).rejects.toThrow('EPERM');
    expect(busy.calls.n).toBe(5);
    const missing = failing('ENOENT');
    await expect(new JsonFileWriter(file, missing.move).write({ n: 1 })).rejects.toThrow('ENOENT');
    expect(missing.calls.n).toBe(1);
  });
});
