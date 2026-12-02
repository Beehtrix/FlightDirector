import { EventEmitter } from 'node:events';
import type { FlightInfo, HookPayload } from '@fd/shared';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { GitWatch, isIgnored, type WatchFn, wireGitWatch } from './git-watch.js';

describe('isIgnored', () => {
  it('ignores object storage, logs, dependencies, and build output', () => {
    for (const p of [
      '.git\\objects\\ab\\cdef',
      '.git/logs/HEAD',
      'node_modules\\react\\index.js',
      'apps\\ui\\node_modules\\x.js',
      'apps/ui/dist/index.js',
      'build/out.o',
      'target/debug/app',
      'src\\App\\obj\\Debug\\App.dll',
      '.venv/Lib/site-packages/x.py',
      '.gradle/8.5/fileHashes/fileHashes.lock',
    ]) {
      expect(isIgnored(p)).toBe(true);
    }
  });

  it('keeps sources and the git files that change on stage, commit, and checkout', () => {
    for (const p of [
      'src\\app.ts',
      'README.md',
      '.git\\index',
      '.git/HEAD',
      '.git/refs/heads/main',
    ]) {
      expect(isIgnored(p)).toBe(false);
    }
  });
});

class FakeWatcher extends EventEmitter {
  closed = false;
  close() {
    this.closed = true;
  }
}

function setup(roots: Record<string, string | null>) {
  const watchers = new Map<string, FakeWatcher>();
  const watch: WatchFn = (dir, listener) => {
    const w = new FakeWatcher();
    w.on('change', (name: string) => listener('change', name));
    watchers.set(dir, w);
    return w;
  };
  const changed: string[] = [];
  const gw = new GitWatch(
    async (cwd) => roots[cwd] ?? null,
    (id) => changed.push(id),
    watch,
  );
  return { gw, watchers, changed };
}

describe('GitWatch', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it('shares one watcher per repo and announces every flight in it, debounced', async () => {
    const { gw, watchers, changed } = setup({ 'C:\\r\\a': 'C:\\r', 'C:\\r\\b': 'C:\\r' });
    await gw.track('f1', 'C:\\r\\a');
    await gw.track('f2', 'C:\\r\\b');
    expect([...watchers.keys()]).toEqual(['C:\\r']);

    const w = watchers.get('C:\\r') as FakeWatcher;
    w.emit('change', 'src\\x.ts');
    w.emit('change', 'src\\y.ts');
    w.emit('change', 'node_modules\\z.js');
    expect(changed).toEqual([]);
    vi.advanceTimersByTime(500);
    expect(changed.sort()).toEqual(['f1', 'f2']);
  });

  it('refreshes even when changes never pause', async () => {
    const { gw, watchers, changed } = setup({ 'C:\r': 'C:\r' });
    await gw.track('f1', 'C:\r');
    const w = watchers.get('C:\r') as FakeWatcher;
    // A log written every 400 ms: the 500 ms quiet the debounce waits for never comes.
    for (let t = 0; t < 3000; t += 400) {
      w.emit('change', 'server.log');
      vi.advanceTimersByTime(400);
    }
    expect(changed).toEqual(['f1']);
    // And it keeps refreshing, once per wait, while the changes go on.
    for (let t = 0; t < 3000; t += 400) {
      w.emit('change', 'server.log');
      vi.advanceTimersByTime(400);
    }
    expect(changed).toEqual(['f1', 'f1']);
  });

  it('ignores changes only in ignored paths', async () => {
    const { gw, watchers, changed } = setup({ 'C:\\r': 'C:\\r' });
    await gw.track('f1', 'C:\\r');
    watchers.get('C:\\r')?.emit('change', '.git\\objects\\aa\\bb');
    vi.advanceTimersByTime(1000);
    expect(changed).toEqual([]);
  });

  it("ignores the app's data folder and Claude's session files inside a watched repo", async () => {
    const watchers = new Map<string, FakeWatcher>();
    const changed: string[] = [];
    const gw = new GitWatch(
      async () => 'C:\\Users\\Jane Doe',
      (id) => changed.push(id),
      (dir, listener) => {
        const w = new FakeWatcher();
        w.on('change', (name: string) => listener('change', name));
        watchers.set(dir, w);
        return w;
      },
      ['C:\\Users\\Jane Doe\\AppData\\Roaming\\FlightDirector', 'C:\\Users\\Jane Doe\\.claude'],
    );
    await gw.track('f1', 'C:\\Users\\Jane Doe\\notes');
    const w = watchers.get('C:\\Users\\Jane Doe') as FakeWatcher;
    w.emit('change', 'AppData\\Roaming\\FlightDirector\\flights.json');
    w.emit('change', '.claude\\projects\\x\\session.jsonl');
    vi.advanceTimersByTime(1000);
    expect(changed).toEqual([]);
    w.emit('change', 'notes\\todo.md');
    vi.advanceTimersByTime(500);
    expect(changed).toEqual(['f1']);
  });

  it('closes the watcher when the last flight in the repo is untracked', async () => {
    const { gw, watchers } = setup({ 'C:\\r\\a': 'C:\\r', 'C:\\r\\b': 'C:\\r' });
    await gw.track('f1', 'C:\\r\\a');
    await gw.track('f2', 'C:\\r\\b');
    gw.untrack('f1');
    expect(watchers.get('C:\\r')?.closed).toBe(false);
    gw.untrack('f2');
    expect(watchers.get('C:\\r')?.closed).toBe(true);
  });

  it('pokes one flight at once (the Stop hook) and skips folders outside any repo', async () => {
    const { gw, watchers, changed } = setup({ 'C:\\plain': null });
    await gw.track('f1', 'C:\\plain');
    expect(watchers.size).toBe(0);
    gw.poke('f1');
    expect(changed).toEqual(['f1']);
  });
});

describe('GitWatch root lookups', () => {
  it('looks up a folder once, also when it is in no repo', async () => {
    let lookups = 0;
    const gw = new GitWatch(
      async () => {
        lookups++;
        return null;
      },
      () => {},
      () => new FakeWatcher(),
    );
    await Promise.all([gw.track('f1', 'C:\\plain'), gw.track('f1', 'C:\\plain')]);
    await gw.track('f1', 'C:\\plain');
    expect(lookups).toBe(1);
  });
});

describe('wireGitWatch', () => {
  it('tracks running flights, untracks exited ones, and refreshes on a Stop hook', () => {
    let flights: Pick<FlightInfo, 'id' | 'cwd' | 'exit'>[] = [];
    let changed = () => {};
    let hooked = (_id: string, _payload: HookPayload) => {};
    const registry = {
      list: () => flights as FlightInfo[],
      onChange: (fn: () => void) => {
        changed = fn;
      },
      onHook: (fn: (id: string, payload: HookPayload) => void) => {
        hooked = fn;
      },
    };
    const calls: string[] = [];
    wireGitWatch(registry, {
      track: async (id, cwd) => {
        calls.push(`track ${id} ${cwd}`);
      },
      untrack: (id) => calls.push(`untrack ${id}`),
      poke: (id) => calls.push(`poke ${id}`),
    });

    const cwd = 'C:\\Users\\Jane Doe\\repo';
    flights = [{ id: 'a', cwd, exit: null }];
    changed();
    hooked('a', { hook_event_name: 'SessionStart' } as HookPayload);
    expect(calls).toEqual([`track a ${cwd}`]);
    hooked('a', { hook_event_name: 'Stop' } as HookPayload);
    flights = [{ id: 'a', cwd, exit: { exitCode: 0 } }];
    changed();
    expect(calls).toEqual([`track a ${cwd}`, 'poke a', 'untrack a']);
  });
});
