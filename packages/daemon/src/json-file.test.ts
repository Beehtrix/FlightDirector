import { mkdir, mkdtemp, readdir, readFile, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { JsonFileWriter } from './json-file.js';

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
