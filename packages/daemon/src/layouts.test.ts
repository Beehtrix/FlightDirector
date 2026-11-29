import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { LayoutStore } from './layouts.js';

const layout = { grid: { root: {} }, panels: {} };
let dir: string;

beforeEach(async () => {
  // A path with a space, like a real userData folder under a Windows profile.
  dir = await mkdtemp(path.join(os.tmpdir(), 'fd layouts '));
});
afterEach(async () => {
  await rm(dir, { recursive: true, force: true });
});

describe('LayoutStore', () => {
  it('starts empty when there is no file', async () => {
    const store = new LayoutStore(path.join(dir, 'layouts.json'));
    expect(await store.get()).toEqual({ last: null, saved: [] });
  });

  it('round-trips through the file', async () => {
    const file = path.join(dir, 'layouts.json');
    const state = { last: layout, saved: [{ name: 'Four up', layout }] };
    await new LayoutStore(file).put(state);
    expect(JSON.parse(await readFile(file, 'utf8'))).toEqual(state);
    expect(await new LayoutStore(file).get()).toEqual(state);
  });

  it('treats a corrupt or invalid file as empty instead of failing', async () => {
    const file = path.join(dir, 'layouts.json');
    await writeFile(file, '{ not json');
    expect(await new LayoutStore(file).get()).toEqual({ last: null, saved: [] });
    await writeFile(file, JSON.stringify({ last: 5 }));
    expect(await new LayoutStore(file).get()).toEqual({ last: null, saved: [] });
  });

  it('keeps state in memory when it has no file', async () => {
    const store = new LayoutStore(null);
    const state = { last: layout, saved: [] };
    await store.put(state);
    expect(await store.get()).toEqual(state);
  });
});
