import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { FlightInfo } from '@fd/shared';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { CreateOptions, FlightRegistry } from './flights.js';
import { GitService } from './git.js';
import { SettingsStore } from './layouts.js';
import { DIRECTOR_NAME, MissionConflict, missionList, startMission } from './mission-start.js';
import { type MissionRecord, MissionService, missionInfo, missionPhase } from './missions.js';
import { WorktreeRepoStore, WorktreeService } from './worktrees.js';

const ID = '5f0c2a8e-3b1d-4e6f-9a7b-1c2d3e4f5a6b';

const flight = (id: string, over: Partial<FlightInfo> = {}): FlightInfo => ({
  id,
  cwd: `D:\\My Work\\shop-${id}`,
  args: [],
  pid: 1,
  exit: null,
  status: 'idle',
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

const record = (over: Partial<MissionRecord> = {}): MissionRecord => ({
  id: ID,
  name: 'Refunds',
  goal: 'Add refunds.',
  repo: 'D:\\My Work\\shop',
  base: 'main',
  args: [],
  cap: 6,
  plan: null,
  approved: false,
  owners: [],
  createdAt: 1,
  landedAt: null,
  ...over,
});

const plan = { summary: '', members: [{ name: 'api', task: 'Endpoint.', owns: ['src/api'] }] };

describe('missionPhase', () => {
  const director = flight('dir', { role: 'director', name: DIRECTOR_NAME });

  it('follows the mission from planning to landed', () => {
    expect(missionPhase(record(), [director])).toBe('planning');
    expect(missionPhase(record({ plan }), [director])).toBe('approval');
    expect(missionPhase(record({ plan, approved: true }), [director])).toBe('working');
    const api = flight('api', { status: 'working' });
    expect(missionPhase(record({ plan, approved: true }), [director, api])).toBe('working');
    const done = flight('api', { status: 'done' });
    expect(missionPhase(record({ plan, approved: true }), [director, done])).toBe('integrating');
    expect(missionPhase(record({ landedAt: 5 }), [])).toBe('landed');
  });

  it('is stopped once its Director has ended without landing', () => {
    expect(missionPhase(record(), [])).toBe('stopped');
    const ended = flight('dir', { role: 'director', exit: { exitCode: 0 }, status: 'exited' });
    expect(missionPhase(record(), [ended])).toBe('stopped');
    // A resumed Director (a new flight) takes over from the one that ended.
    const resumed = flight('dir2', { role: 'director' });
    expect(missionInfo(record(), [ended, resumed])).toMatchObject({
      phase: 'planning',
      directorId: 'dir2',
    });
  });

  it('lists started members by name, never the Director or another mission', () => {
    const other = flight('x', { constellation: { id: 'other', name: 'Other' } });
    expect(missionInfo(record(), [director, flight('api'), other]).started).toEqual([
      { name: 'api', flightId: 'api' },
    ]);
  });
});

describe('MissionService', () => {
  let dir: string;
  beforeAll(() => {
    dir = mkdtempSync(path.join(os.tmpdir(), 'fd missions '));
  });
  afterAll(() => rmSync(dir, { recursive: true, force: true }));

  it('saves records and logs, and reads them back after a restart', async () => {
    const file = path.join(dir, 'missions.json');
    const logs = path.join(dir, 'missions');
    let changes = 0;
    const a = new MissionService(file, logs, () => 42);
    a.onChange(() => changes++);
    await a.load();
    await a.add(record());
    await a.update(ID, (r) => ({ ...r, plan, approved: true }));
    await a.log(ID, { kind: 'plan', text: 'Approved.' });
    await a.settled();
    // Log lines go to onLog listeners, not to record changes.
    expect(changes).toBe(2);

    const b = new MissionService(file, logs);
    await b.load();
    expect(b.get(ID)).toMatchObject({ approved: true, plan });
    expect(await b.readLog(ID)).toEqual([{ at: 42, kind: 'plan', text: 'Approved.' }]);
    // A damaged line is skipped, not fatal.
    writeFileSync(
      path.join(logs, `${ID}.jsonl`),
      `{nope\n${JSON.stringify({ at: 1, kind: 'git', text: 'x' })}\n`,
    );
    expect(await b.readLog(ID)).toEqual([{ at: 1, kind: 'git', text: 'x' }]);
    await expect(b.update('missing', (r) => r)).rejects.toThrow(/unknown mission/);
  });

  it('keeps logs in memory without a folder', async () => {
    const m = new MissionService(null, null, () => 7);
    await m.add(record());
    await m.log(ID, { kind: 'mission', text: 'Started.' });
    expect(await m.readLog(ID)).toEqual([{ at: 7, kind: 'mission', text: 'Started.' }]);
  });
});

describe('startMission', () => {
  let base: string;
  let repo: string;
  const git = (cwd: string, ...args: string[]) =>
    execFileSync('git', ['-c', 'user.name=Test', '-c', 'user.email=test@example.com', ...args], {
      cwd,
      encoding: 'utf8',
    });

  beforeAll(() => {
    base = mkdtempSync(path.join(os.tmpdir(), 'fd missions repo '));
    repo = path.join(base, 'My Shop');
    mkdirSync(repo);
    git(repo, 'init', '-q', '-b', 'main');
    writeFileSync(path.join(repo, 'README.md'), 'shop\n');
    git(repo, 'add', '.');
    git(repo, 'commit', '-q', '-m', 'first');
  });
  afterAll(() => rmSync(base, { recursive: true, force: true }));

  // A registry that records what would start, instead of running claude.
  const services = () => {
    const flights: FlightInfo[] = [];
    const created: { cwd: string; options: CreateOptions }[] = [];
    const registry = { list: () => flights } as unknown as FlightRegistry;
    const git = new GitService();
    const s = {
      registry,
      missions: new MissionService(null, null),
      git,
      settings: new SettingsStore(null),
      worktrees: new WorktreeService(git),
      worktreeRepos: new WorktreeRepoStore(null),
    };
    const create = async (cwd: string, options: CreateOptions) => {
      created.push({ cwd, options });
      const f = flight(`f${created.length}`, {
        cwd,
        name: options.name ?? null,
        ...(options.role ? { role: options.role } : {}),
        ...(options.constellation ? { constellation: options.constellation } : {}),
      });
      flights.push(f);
      return f;
    };
    return { s, create, created, flights };
  };

  it('starts the Director in its own worktree on the landing branch, with its brief', async () => {
    const { s, create, created } = services();
    const out = await startMission(s, { repo, goal: 'Add refunds to the shop.', cap: 3 }, create);
    expect(out.mission).toMatchObject({
      name: 'Add refunds to the shop',
      base: 'main',
      cap: 3,
      phase: 'planning',
      directorId: out.director.id,
      approved: false,
    });
    const [director] = created;
    expect(director?.options).toMatchObject({
      name: DIRECTOR_NAME,
      role: 'director',
      constellation: { id: out.mission.id, name: 'Add refunds to the shop' },
    });
    expect(director?.options.worktree?.branch).toBe(
      'constellation/add-refunds-to-the-shop/landing',
    );
    expect(existsSync(director?.cwd as string)).toBe(true);
    expect(director?.options.prompt).toContain('The goal: Add refunds to the shop.');
    expect(await s.missions.readLog(out.mission.id)).toMatchObject([
      { kind: 'mission', text: 'Mission started on main: Add refunds to the shop.' },
    ]);
    expect(missionList(s)).toHaveLength(1);
    expect(readFileSync(path.join(repo, 'README.md'), 'utf8')).toBe('shop\n');
  });

  it('refuses a second running mission under the same name, and a repo not on a branch', async () => {
    const { s, create } = services();
    await startMission(s, { repo, goal: 'One.', name: 'Twins' }, create);
    await expect(startMission(s, { repo, goal: 'Two.', name: 'twins' }, create)).rejects.toThrow(
      MissionConflict,
    );
    const detached = path.join(base, 'Detached');
    mkdirSync(detached);
    git(detached, 'init', '-q', '-b', 'main');
    git(detached, 'commit', '-q', '--allow-empty', '-m', 'one');
    git(detached, 'checkout', '-q', '--detach');
    await expect(startMission(s, { repo: detached, goal: 'x' }, create)).rejects.toThrow(
      /not on a branch/,
    );
  });

  it('starts a written crew already approved, with its owners', async () => {
    const { s, create, created } = services();
    const crew = { summary: 'Written by you.', members: plan.members };
    const out = await startMission(s, { repo, goal: 'Crew.', name: 'Crew', crew }, create);
    expect(out.mission).toMatchObject({
      approved: true,
      plan: crew,
      owners: [{ path: 'src/api', member: 'api' }],
    });
    expect(created[0]?.options.prompt).toContain('The user wrote the crew themselves');
  });
});
