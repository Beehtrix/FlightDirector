import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { FlightInfo } from '@fd/shared';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanupMission, type DirectorServices, wireMissionCleanup } from './director.js';
import { GitService } from './git.js';
import { LandingService } from './landing.js';
import { type MissionRecord, MissionService } from './missions.js';
import { WorktreeService } from './worktrees.js';

const ID = '5f0c2a8e-3b1d-4e6f-9a7b-1c2d3e4f5a6b';
let base: string;
let repo: string;
const git = (cwd: string, ...args: string[]) =>
  execFileSync('git', ['-c', 'user.name=Test', '-c', 'user.email=test@example.com', ...args], {
    cwd,
    encoding: 'utf8',
  }).trim();
const commit = (cwd: string, file: string, text: string) => {
  writeFileSync(path.join(cwd, file), `${text}\n`);
  git(cwd, 'add', '-A');
  git(cwd, 'commit', '-q', '-m', text);
};

const mission: MissionRecord = {
  id: ID,
  name: 'Refunds',
  goal: 'g',
  repo: '',
  base: 'main',
  args: [],
  cap: 6,
  plan: {
    summary: '',
    members: [
      { name: 'api', task: 't', owns: [] },
      { name: 'web', task: 't', owns: [] },
    ],
  },
  approved: true,
  owners: [],
  createdAt: 0,
  landedAt: null,
};

const flight = (id: string, over: Partial<FlightInfo>): FlightInfo => ({
  id,
  cwd: repo,
  args: [],
  pid: 1,
  exit: { exitCode: 0 },
  status: 'exited',
  statusSince: 0,
  sessionId: null,
  hasConversation: false,
  muted: false,
  notice: null,
  name: id,
  color: '#4e94ce',
  worktree: null,
  stopped: false,
  crashSeen: false,
  hooksMissing: false,
  promptPending: false,
  constellation: { id: ID, name: 'Refunds' },
  ...over,
});

// main, with the Director's branch (landing) in its own worktree, and api merged into it.
let director: string;
beforeEach(() => {
  base = mkdtempSync(path.join(os.tmpdir(), 'fd landing svc '));
  repo = path.join(base, 'shop');
  execFileSync('git', ['init', '-q', '-b', 'main', repo]);
  commit(repo, 'a.txt', 'first');
  git(repo, 'branch', 'constellation/refunds/api');
  director = path.join(base, 'director');
  git(repo, 'worktree', 'add', '-q', '-b', 'constellation/refunds/landing', director, 'main');
  const api = path.join(base, 'api');
  git(repo, 'worktree', 'add', '-q', api, 'constellation/refunds/api');
  commit(api, 'api.txt', 'api work');
  git(director, 'merge', '-q', '--no-ff', '-m', 'Merge api', 'constellation/refunds/api');
  git(repo, 'worktree', 'remove', api);
});
// git may still hold the folder for a moment after a test that timed out on a busy machine.
afterEach(() => rmSync(base, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }));

const m = () => ({ ...mission, repo });
const crew = () => [
  flight('dir', {
    role: 'director',
    worktree: { repo, path: director, branch: 'constellation/refunds/landing' },
  }),
  flight('api', {}),
];

describe('LandingService', () => {
  it('fast-forwards a clean checkout of the base to the Director branch', async () => {
    const out = await new LandingService().land(m(), crew());
    expect(out).toEqual({ landed: true, commits: 2, base: 'main', how: 'checkout' });
    expect(git(repo, 'rev-parse', 'main')).toBe(
      git(repo, 'rev-parse', 'constellation/refunds/landing'),
    );
    expect(readFileSync(path.join(repo, 'api.txt'), 'utf8')).toBe('api work\n');
    const branches = await new LandingService().deleteBranches(m(), ['api']);
    // The landing branch is still checked out in the Director's worktree, so git keeps it.
    expect(branches.deleted).toEqual(['constellation/refunds/api']);
    expect(branches.kept[0]).toMatch(/^constellation\/refunds\/landing/);
  });

  it('lands past an untracked file in the checkout, which a fast-forward never touches', async () => {
    writeFileSync(path.join(repo, 'scratch.txt'), 'notes\n');
    expect(await new LandingService().land(m(), crew())).toMatchObject({ landed: true });
    expect(readFileSync(path.join(repo, 'scratch.txt'), 'utf8')).toBe('notes\n');
  });

  it('leaves it to git when an untracked file is in the way', async () => {
    writeFileSync(path.join(repo, 'api.txt'), 'mine, never added\n');
    const before = git(repo, 'rev-parse', 'main');
    expect(await new LandingService().land(m(), crew())).toMatchObject({
      landed: false,
      reason: expect.stringMatching(/main could not be moved/),
    });
    expect(git(repo, 'rev-parse', 'main')).toBe(before);
    expect(readFileSync(path.join(repo, 'api.txt'), 'utf8')).toBe('mine, never added\n');
  });

  it('never touches a checkout with uncommitted changes', async () => {
    writeFileSync(path.join(repo, 'a.txt'), 'mine\n');
    const before = git(repo, 'rev-parse', 'main');
    const out = await new LandingService().land(m(), crew());
    expect(out).toMatchObject({
      landed: false,
      reason: expect.stringMatching(/uncommitted changes \(a\.txt\)/),
    });
    expect(git(repo, 'rev-parse', 'main')).toBe(before);
    expect(readFileSync(path.join(repo, 'a.txt'), 'utf8')).toBe('mine\n');
  });

  it('refuses a base that moved on, an unmerged member, busy members, and its own changes', async () => {
    const svc = new LandingService();
    commit(repo, 'b.txt', 'main moved');
    expect(await svc.land(m(), crew())).toMatchObject({
      reason: expect.stringMatching(/^main has moved on/),
    });
    git(director, 'merge', '-q', '-m', 'Merge main', 'main');

    git(repo, 'branch', 'constellation/refunds/web');
    const web = path.join(base, 'web');
    git(repo, 'worktree', 'add', '-q', web, 'constellation/refunds/web');
    commit(web, 'web.txt', 'web work');
    expect(await svc.land(m(), crew())).toMatchObject({
      reason: expect.stringMatching(/^Not merged into your branch yet: web/),
    });
    // A member the Director stopped on purpose does not hold landing back.
    const stopped = [...crew(), flight('web', { stopped: true })];
    expect(
      await svc.land(m(), [...stopped, flight('x', { exit: null, status: 'working' })]),
    ).toMatchObject({
      reason: expect.stringMatching(/still working/),
    });
    writeFileSync(path.join(director, 'wip.txt'), 'wip\n');
    expect(await svc.land(m(), stopped)).toMatchObject({
      reason: expect.stringMatching(/^You have uncommitted changes \(wip\.txt\)/),
    });
    rmSync(path.join(director, 'wip.txt'));
    expect(await svc.land(m(), stopped)).toMatchObject({ landed: true, commits: 3 });
  });

  it('holds back for a started member the plan no longer names', async () => {
    // docs started under an earlier plan; the Director then proposed one without it.
    git(repo, 'branch', 'constellation/refunds/docs');
    const docs = path.join(base, 'docs');
    git(repo, 'worktree', 'add', '-q', docs, 'constellation/refunds/docs');
    commit(docs, 'docs.txt', 'docs work');
    const svc = new LandingService();
    const before = git(repo, 'rev-parse', 'main');
    expect(await svc.land(m(), [...crew(), flight('docs', {})])).toMatchObject({
      landed: false,
      reason: expect.stringMatching(/^Not merged into your branch yet: docs/),
    });
    expect(git(repo, 'rev-parse', 'main')).toBe(before);
    expect(await svc.land(m(), [...crew(), flight('docs', { stopped: true })])).toMatchObject({
      landed: true,
    });
  });

  it('moves the base ref when it is checked out nowhere', async () => {
    git(repo, 'checkout', '-q', '-b', 'elsewhere');
    const out = await new LandingService().land(m(), crew());
    expect(out).toMatchObject({ landed: true, how: 'ref' });
    expect(git(repo, 'rev-parse', 'main')).toBe(
      git(repo, 'rev-parse', 'constellation/refunds/landing'),
    );
    expect(git(repo, 'branch', '--show-current')).toBe('elsewhere');
  });
});

describe('cleanupMission', () => {
  // No flight on the board: the member's row was closed, or the daemon restarted after landing.
  const services = (missions: MissionService, flights: FlightInfo[] = []) => {
    const cleared: string[] = [];
    const s = {
      registry: {
        list: () => flights,
        stop: () => undefined,
        clearWorktree: (id: string) => cleared.push(id),
      },
      missions,
      worktrees: new WorktreeService(new GitService()),
      landing: new LandingService(),
    } as unknown as DirectorServices;
    return { s, cleared };
  };

  it('removes the mission worktrees and branches it finds in git, with no flight to go by', async () => {
    const missions = new MissionService(null, null);
    await missions.add({ ...m(), landedAt: 1 });
    await new LandingService().land(m(), crew());
    const { s } = services(missions);
    await cleanupMission(s, ID);
    expect(existsSync(director)).toBe(false);
    expect(git(repo, 'branch', '--list', 'constellation/*')).toBe('');
    expect(missions.get(ID)?.cleanedAt).toEqual(expect.any(Number));
    expect((await missions.readLog(ID)).at(-1)?.text).toBe(
      'Cleaned up: removed 1 worktree and deleted 2 branches.',
    );
  });

  it('keeps a worktree with uncommitted changes, and says so', async () => {
    const missions = new MissionService(null, null);
    await missions.add({ ...m(), landedAt: 1 });
    await new LandingService().land(m(), crew());
    writeFileSync(path.join(director, 'wip.txt'), 'wip\n');
    const { s, cleared } = services(missions, crew());
    await cleanupMission(s, ID);
    expect(existsSync(director)).toBe(true);
    expect(cleared).toEqual([]);
    expect((await missions.readLog(ID)).at(-1)?.text).toMatch(
      /removed 0 worktrees and deleted 1 branch\. Kept: dir's worktree \(1 uncommitted file\)/,
    );
  });

  it('cleans up at start a mission that landed but was never cleaned', async () => {
    const missions = new MissionService(null, null);
    await missions.add({ ...m(), landedAt: 1 });
    await new LandingService().land(m(), crew());
    const { s } = services(missions);
    (s.registry as unknown as { onHook: () => void }).onHook = () => undefined;
    wireMissionCleanup(s);
    // Cleanup runs several git commands; on a busy machine that takes more than a second.
    await vi.waitFor(() => expect(missions.get(ID)?.cleanedAt).toEqual(expect.any(Number)), {
      timeout: 20_000,
    });
    expect(existsSync(director)).toBe(false);
  });
});
