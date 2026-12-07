import path from 'node:path';
import type { FlightInfo } from '@fd/shared';
import { describe, expect, it } from 'vitest';
import type { RunGit } from './git.js';
import { MissionService } from './missions.js';
import {
  MAX_PER_TURN,
  parseNames,
  parseStatusFiles,
  ShellWriteWatch,
  shellWrites,
} from './shell-writes.js';

const ID = '5f0c2a8e-3b1d-4e6f-9a7b-1c2d3e4f5a6b';
const repo = path.join('D:', 'My Work', 'shop');
const root = path.join('D:', 'My Work', '.flights', 'shop', 'refunds-web');
const owners = [
  { path: 'src/routes/**', member: 'api' },
  { path: 'web', member: 'web' },
];

const flight = (over: Partial<FlightInfo> = {}): FlightInfo => ({
  id: 'web',
  cwd: root,
  args: [],
  pid: 1,
  exit: null,
  status: 'done',
  statusSince: 0,
  sessionId: null,
  hasConversation: false,
  muted: false,
  notice: null,
  name: 'web',
  color: '#4e94ce',
  worktree: { repo, path: root, branch: 'constellation/refunds/web', base: 'main' },
  stopped: false,
  crashSeen: false,
  hooksMissing: false,
  promptPending: false,
  constellation: { id: ID, name: 'Refunds' },
  ...over,
});

describe('parseStatusFiles', () => {
  it('reads changed, untracked, and deleted files, with spaces in their names', () => {
    const out = [' M src/a.ts', 'A  docs/My Notes.md', '?? new file.txt', ' D gone.ts', ''].join(
      '\0',
    );
    expect(parseStatusFiles(out)).toEqual([
      'src/a.ts',
      'docs/My Notes.md',
      'new file.txt',
      'gone.ts',
    ]);
    expect(parseStatusFiles('')).toEqual([]);
  });

  it('counts a renamed file under both names, and a copy under the new one only', () => {
    const out = ['R  src/new.ts', 'src/old.ts', 'C  copy.ts', 'origin.ts', ' M last.ts', ''].join(
      '\0',
    );
    expect(parseStatusFiles(out)).toEqual(['src/new.ts', 'src/old.ts', 'copy.ts', 'last.ts']);
  });
});

describe('untracked folders (#317)', () => {
  it('reports a new folder that holds or sits in a path another member owns', () => {
    expect(shellWrites({ name: 'web' }, ['src/', 'README.md'], owners)).toEqual([
      { file: 'src/', owner: 'api' },
    ]);
    expect(shellWrites({ name: 'web' }, ['src/routes/new/'], owners)).toEqual([
      { file: 'src/routes/new/', owner: 'api' },
    ]);
    expect(shellWrites({ name: 'api' }, ['src/'], owners)).toEqual([]);
    expect(shellWrites({ name: 'web' }, ['docs/'], owners)).toEqual([]);
  });
});

describe('parseNames', () => {
  it('reads NUL-terminated names', () => {
    expect(parseNames('src/a.ts\0docs/My Notes.md\0')).toEqual(['src/a.ts', 'docs/My Notes.md']);
    expect(parseNames('')).toEqual([]);
  });
});

describe('shellWrites', () => {
  it("picks the files another member owns, once each, and not the member's own or open ones", () => {
    const changed = ['src/routes/login.ts', 'SRC/Routes/login.ts', 'web/Form.tsx', 'README.md'];
    expect(shellWrites({ name: 'web' }, changed, owners)).toEqual([
      { file: 'src/routes/login.ts', owner: 'api' },
    ]);
    expect(shellWrites({ name: ' API ' }, changed, owners)).toEqual([
      { file: 'web/Form.tsx', owner: 'web' },
    ]);
  });

  it('leaves out a file the member changed with its edit tools', () => {
    const me = { name: 'web', touched: ['src/Routes/login.ts'] };
    expect(shellWrites(me, ['src/routes/login.ts', 'src/routes/logout.ts'], owners)).toEqual([
      { file: 'src/routes/logout.ts', owner: 'api' },
    ]);
  });
});

describe('ShellWriteWatch', () => {
  async function setup(flights: FlightInfo[], git: RunGit) {
    const missions = new MissionService(null, null);
    await missions.add({
      id: ID,
      name: 'Refunds',
      goal: 'g',
      repo,
      base: 'main',
      args: [],
      cap: 6,
      plan: null,
      approved: true,
      owners,
      createdAt: 0,
      landedAt: null,
    });
    const told: string[] = [];
    const asked: string[][] = [];
    const watch = new ShellWriteWatch({
      flights: () => flights,
      missions,
      tell: (_id, text) => told.push(text),
      run: (cwd, args) => {
        asked.push(args);
        return git(cwd, args);
      },
    });
    return { missions, told, asked, watch };
  }
  const status =
    (out: string): RunGit =>
    async (_cwd, args) => {
      if (args[0] === 'status') return out;
      throw new Error('unknown revision');
    };

  it('logs and notes each file once, and none that set_owner has opened to the member', async () => {
    let out = ' M src/routes/login.ts\0?? web/Form.tsx\0';
    const s = await setup([flight()], (cwd, args) => status(out)(cwd, args));
    await s.watch.check('web');
    await s.watch.check('web');
    expect(s.told).toEqual([
      'web changed src/routes/login.ts, which api owns, outside the edit tools.',
    ]);
    expect(await s.missions.readLog(ID)).toMatchObject([
      {
        kind: 'ownership',
        member: 'web',
        text: 'Changed src/routes/login.ts, which api owns, outside the edit tools.',
      },
    ]);
    // Opened to the member by set_owner: its other files there are no longer reported.
    await s.missions.update(ID, (r) => ({
      ...r,
      owners: [{ path: 'src/routes/**', member: 'web' }],
    }));
    out = ' M src/routes/login.ts\0 M src/routes/logout.ts\0';
    await s.watch.check('web');
    expect(s.told).toHaveLength(1);
  });

  it('reads committed changes since the base, and only the status when there is no base', async () => {
    const git: RunGit = async (_cwd, args) =>
      args[0] === 'status' ? '' : 'src/routes/login.ts\0README.md\0';
    const s = await setup([flight()], git);
    await s.watch.check('web');
    expect(s.asked[1]).toEqual(['diff', '--name-only', '--no-renames', '-z', 'main...HEAD', '--']);
    expect(s.told).toHaveLength(1);
    const worktree = { repo, path: root, branch: 'constellation/refunds/web' };
    const none = await setup([flight({ worktree })], git);
    await none.watch.check('web');
    expect(none.asked).toHaveLength(1);
    expect(none.told).toEqual([]);
  });

  it('checks only a member with a worktree, in a mission that is still running', async () => {
    const dirty = status(' M src/routes/login.ts\0');
    const skipped = [
      flight({ role: 'director' }),
      flight({ worktree: undefined }),
      flight({ worktreeRemoved: true }),
      flight({ constellation: undefined }),
      flight({ constellation: { id: 'other', name: 'Other' } }),
    ];
    for (const f of skipped) {
      const s = await setup([f], dirty);
      await s.watch.check('web');
      expect(s.asked).toEqual([]);
    }
    const landed = await setup([flight()], dirty);
    await landed.missions.update(ID, (r) => ({ ...r, landedAt: 1 }));
    await landed.watch.check('web');
    await landed.watch.check('nobody');
    expect(landed.asked).toEqual([]);
  });

  it('reports a limited number of files after one turn, and the rest after the next', async () => {
    const files = Array.from({ length: MAX_PER_TURN + 3 }, (_, i) => `src/routes/${i}.ts`);
    const s = await setup([flight()], status(files.map((f) => `?? ${f}\0`).join('')));
    await s.watch.check('web');
    expect(s.told).toHaveLength(MAX_PER_TURN);
    await s.watch.check('web');
    expect(s.told).toHaveLength(MAX_PER_TURN + 3);
  });
});
