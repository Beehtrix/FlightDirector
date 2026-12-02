import type { DaemonConnection, FlightInfo } from '@fd/shared';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { dismissOneResumable, getSettings, gitApi, launchApi } from './daemon';

const conn: DaemonConnection = { port: 51234, token: 't'.repeat(64), devCwds: [] };

const flight = (id: string, cwd: string): FlightInfo => ({
  id,
  cwd,
  args: [],
  pid: 1,
  exit: null,
  status: 'starting',
  statusSince: 0,
  sessionId: null,
  hasConversation: false,
  muted: false,
  notice: null,
  name: null,
  color: '#4e94ce',
  worktree: null,
  stopped: false,
  crashSeen: false,
  hooksMissing: false,
  promptPending: false,
});

const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });

/** Stub fetch with one handler; returns the calls it saw. */
function stubFetch(handler: (url: string, init: RequestInit) => Response) {
  const calls: { url: string; init: RequestInit }[] = [];
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string, init: RequestInit) => {
      calls.push({ url, init });
      return handler(url, init);
    }),
  );
  return calls;
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('launchApi.start', () => {
  it('keeps going after a failed flight and names the failure', async () => {
    const calls = stubFetch((_url, init) => {
      const { cwd } = JSON.parse(String(init.body)) as { cwd: string };
      if (cwd === 'C:\\b') return json(400, { error: 'folder already exists: C:\\b' });
      return json(201, flight(cwd.slice(-1), cwd));
    });
    const result = await launchApi(conn).start([
      { name: 'a', repoPath: 'C:\\a' },
      { name: 'b', repoPath: 'C:\\b' },
      { name: 'c', repoPath: 'C:\\c' },
    ]);
    expect(result.started.map((f) => f.cwd)).toEqual(['C:\\a', 'C:\\c']);
    expect(result.failed).toEqual([{ name: 'b', error: 'folder already exists: C:\\b' }]);
    expect(calls).toHaveLength(3);
  });
});

describe('launchApi.removeWorktree', () => {
  it('returns 0 when removed and the change count on a 409', async () => {
    stubFetch(() => json(200, {}));
    expect(await launchApi(conn).removeWorktree('f1', false)).toBe(0);
    stubFetch(() => json(409, { error: 'uncommitted changes', changes: 3 }));
    expect(await launchApi(conn).removeWorktree('f1', false)).toBe(3);
  });

  it('throws the message of any other 409, and sends force=1 when forced', async () => {
    stubFetch(() => json(409, { error: 'not a worktree flight' }));
    await expect(launchApi(conn).removeWorktree('f1', false)).rejects.toThrow(
      'not a worktree flight',
    );
    const calls = stubFetch(() => json(200, {}));
    await launchApi(conn).removeWorktree('f 1', true);
    expect(calls[0]?.url).toBe('http://127.0.0.1:51234/flights/f%201/worktree?force=1');
    expect(calls[0]?.init.method).toBe('DELETE');
  });
});

describe('launchApi.removeLaunchWorktree', () => {
  it('posts the repo, path, and force, and returns the change count on a 409', async () => {
    const tree = {
      repo: 'D:\\My Repo',
      path: 'D:\\.flights\\My Repo\\api',
      branch: 'flight/api',
      changes: 2,
      inUse: false,
    };
    const calls = stubFetch(() => json(409, { error: 'uncommitted changes', changes: 2 }));
    expect(await launchApi(conn).removeLaunchWorktree(tree, false)).toBe(2);
    expect(calls[0]?.url).toBe('http://127.0.0.1:51234/worktrees/remove');
    expect(calls[0]?.init.method).toBe('POST');
    expect(JSON.parse(String(calls[0]?.init.body))).toEqual({
      repo: tree.repo,
      path: tree.path,
      force: false,
    });
    stubFetch(() => json(200, {}));
    expect(await launchApi(conn).removeLaunchWorktree(tree, true)).toBe(0);
  });
});

describe('launchApi recent folders', () => {
  it('lists, forgets one by path, and starts a plain flight in one', async () => {
    const folder = 'D:\\My Repo';
    const calls = stubFetch((_url, init) =>
      init.method === 'POST'
        ? json(201, flight('f1', folder))
        : json(200, init.method === 'DELETE' ? [] : [{ path: folder, exists: true }]),
    );
    const api = launchApi(conn);
    expect(await api.recent()).toEqual([{ path: folder, exists: true }]);
    expect(await api.forgetRecent(folder)).toEqual([]);
    expect(calls[1]?.url).toBe(`http://127.0.0.1:51234/recent?path=${encodeURIComponent(folder)}`);
    expect(calls[1]?.init.method).toBe('DELETE');
    expect((await api.startIn(folder)).id).toBe('f1');
    expect(JSON.parse(String(calls[2]?.init.body))).toEqual({ cwd: folder });
  });
});

describe('dismissOneResumable', () => {
  it('deletes one record and returns the ones still offered', async () => {
    const left = {
      id: 'b',
      cwd: 'D:\\My Repo',
      args: [],
      sessionId: 'deadbeef-0000-4000-8000-000000000001',
      savedAt: 1,
    };
    const calls = stubFetch(() => json(200, [left]));
    expect(await dismissOneResumable(conn, 'a 1')).toEqual([left]);
    expect(calls[0]?.url).toBe('http://127.0.0.1:51234/resumable/a%201');
    expect(calls[0]?.init.method).toBe('DELETE');
  });
});

describe('gitApi.saveFile', () => {
  it('reports a 409 as a conflict and throws the message of a 400', async () => {
    stubFetch(() => json(409, { conflict: true }));
    expect(await gitApi(conn).saveFile('f1', 'a.ts', 'x', 'h')).toEqual({ conflict: true });
    stubFetch(() => json(400, { error: 'cannot write inside .git: .git/config' }));
    await expect(gitApi(conn).saveFile('f1', '.git/config', 'x', 'h')).rejects.toThrow(
      'cannot write inside .git',
    );
  });
});

describe('request', () => {
  it('throws HTTP <status> when the error body is not an error response', async () => {
    stubFetch(() => json(500, { nope: true }));
    await expect(getSettings(conn)).rejects.toThrow('HTTP 500');
  });

  it('sends the token as a bearer header', async () => {
    const calls = stubFetch(() => json(200, {}));
    await getSettings(conn);
    expect(calls[0]?.init.headers).toMatchObject({ Authorization: `Bearer ${conn.token}` });
  });
});
