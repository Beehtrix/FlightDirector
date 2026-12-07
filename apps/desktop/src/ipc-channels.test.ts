// The fd:* IPC channel names are written twice: in the preload and in Electron main. A name that
// differs on one side is dropped silently by Electron, so check that both sides use the same set.
import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

// fileURLToPath, not the URL's pathname, which keeps a space as %20 and so finds no folder when
// the repo's path has one.
const dir = path.dirname(fileURLToPath(import.meta.url));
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

  it('are each handled only after checking who sent the message (#298)', () => {
    const guard = /fromWindow\(|mayGetConnection\(|fromBoard\(/;
    let handlers = 0;
    for (const file of readdirSync(dir)) {
      if (!file.endsWith('.ts') || file.endsWith('.test.ts')) continue;
      const text = readFileSync(path.join(dir, file), 'utf8');
      for (const m of text.matchAll(/ipcMain\.(?:handle|on)\('(fd:[a-z-]+)',\s*/g)) {
        handlers++;
        // The handler's first lines, or those of the function it names.
        let body = text.slice((m.index ?? 0) + m[0].length, (m.index ?? 0) + m[0].length + 200);
        const named = /^([A-Za-z_]\w*)\)/.exec(body)?.[1];
        if (named) {
          const at = text.search(new RegExp(`const ${named} = `));
          expect(at, `${file}: ${m[1]} names ${named}, defined nowhere`).toBeGreaterThan(-1);
          body = text.slice(at, at + 200);
        }
        expect(guard.test(body), `${file}: ${m[1]} does not check its sender first`).toBe(true);
      }
    }
    expect(handlers).toBeGreaterThan(15);
  });
});
