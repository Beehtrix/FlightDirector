import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { runGit } from './git.js';
import { LandingWatch, parseCommitLines } from './landing-watch.js';
import { MissionService } from './missions.js';

const ID = '5f0c2a8e-3b1d-4e6f-9a7b-1c2d3e4f5a6b';
let repo: string;
const git = (...args: string[]) =>
  execFileSync('git', ['-c', 'user.name=Test', '-c', 'user.email=test@example.com', ...args], {
    cwd: repo,
    encoding: 'utf8',
  });
const commit = (file: string, message: string) => {
  writeFileSync(path.join(repo, file), `${message}\n`);
  git('add', '-A');
  git('commit', '-q', '-m', message);
};

beforeAll(() => {
  repo = mkdtempSync(path.join(os.tmpdir(), 'fd landing '));
  git('init', '-q', '-b', 'main');
  commit('a.txt', 'first');
});
afterAll(() => rmSync(repo, { recursive: true, force: true }));

describe('parseCommitLines', () => {
  it('reads git log lines oldest first', () => {
    expect(parseCommitLines('b2 Second\n\na1 First\n')).toEqual(['a1 First', 'b2 Second']);
  });
});

describe('LandingWatch', () => {
  it('logs each new commit on the Director branch, the Director’s own line only', async () => {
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
      owners: [],
      createdAt: 0,
      landedAt: null,
    });
    const watch = new LandingWatch(missions, runGit, 0);
    // No branch yet: nothing to log.
    await watch.check(ID);
    git('branch', 'constellation/refunds/landing');
    git('branch', 'constellation/refunds/api');
    git('checkout', '-q', 'constellation/refunds/api');
    commit('api.txt', 'api work');
    git('checkout', '-q', 'constellation/refunds/landing');
    git('merge', '-q', '--no-ff', '-m', 'Merge api', 'constellation/refunds/api');
    git('checkout', '-q', 'main');
    await watch.check(ID);
    await watch.check(ID);
    const lines = (await missions.readLog(ID)).map((e) => [
      e.kind,
      e.text.replace(/[0-9a-f]{7,} /, ''),
    ]);
    expect(lines).toEqual([['git', 'Your branch: Merge api']]);
    watch.dispose();
    // After a restart the watch starts from where the branch is: nothing is logged twice.
    const restarted = new LandingWatch(missions, runGit, 0);
    await restarted.prime();
    await restarted.check(ID);
    expect(await missions.readLog(ID)).toHaveLength(1);
  });
});
