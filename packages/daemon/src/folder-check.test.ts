import os from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { isDirectoryWithin } from './folder-check.js';

describe('isDirectoryWithin', () => {
  it('says whether the path is a folder', async () => {
    expect(await isDirectoryWithin(os.tmpdir())).toBe(true);
    expect(await isDirectoryWithin(path.join(os.tmpdir(), 'fd no such folder'))).toBe(false);
    expect(await isDirectoryWithin('C:\\x', 1000, async () => ({ isDirectory: () => false }))).toBe(
      false,
    );
  });

  it('gives up on a folder that never answers', async () => {
    const started = Date.now();
    expect(await isDirectoryWithin('\\\\dead\\share', 20, () => new Promise(() => {}))).toBe(false);
    expect(Date.now() - started).toBeLessThan(1000);
  });

  it('keeps the first answer when the folder answers late', async () => {
    let answer: (s: { isDirectory(): boolean }) => void = () => {};
    const slow = new Promise<{ isDirectory(): boolean }>((resolve) => {
      answer = resolve;
    });
    const asked = isDirectoryWithin('\\\\slow\\share', 10, () => slow);
    expect(await asked).toBe(false);
    answer({ isDirectory: () => true });
    expect(await asked).toBe(false);
  });
});
