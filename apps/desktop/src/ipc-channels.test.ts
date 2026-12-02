// The fd:* IPC channel names are written twice: in the preload and in Electron main. A name that
// differs on one side is dropped silently by Electron, so check that both sides use the same set.
import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

const dir = path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1'));
const channels = (text: string) => new Set(text.match(/'fd:[a-z-]+'/g) ?? []);

describe('IPC channel names', () => {
  it('match between the preload and Electron main', () => {
    const preload = channels(readFileSync(path.join(dir, 'preload.cts'), 'utf8'));
    const main = new Set<string>();
    for (const file of readdirSync(dir)) {
      if (!file.endsWith('.ts') || file.endsWith('.test.ts')) continue;
      for (const c of channels(readFileSync(path.join(dir, file), 'utf8'))) main.add(c);
    }
    expect(preload.size).toBeGreaterThan(10);
    expect([...preload].sort()).toEqual([...main].sort());
  });
});
