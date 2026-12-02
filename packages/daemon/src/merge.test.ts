import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { MergeService } from './merge.js';

// A real repo with main checked out, and member branches api and web from it. api adds api.txt
// and changes shared.txt; web adds web.txt; clash changes shared.txt differently from api.
let repo: string;
const git = (...args: string[]) =>
  execFileSync('git', args, {
    cwd: repo,
    env: {
      ...process.env,
      GIT_AUTHOR_NAME: 't',
      GIT_AUTHOR_EMAIL: 't@t',
      GIT_COMMITTER_NAME: 't',
      GIT_COMMITTER_EMAIL: 't@t',
    },
    encoding: 'utf8',
  }).trim();
const commitOn = (branch: string, file: string, text: string) => {
  git('checkout', '-q', branch);
  writeFileSync(path.join(repo, file), text);
  git('add', '-A');
  git('commit', '-q', '-m', `${branch}: ${file}`);
};
const target = (member: string) => ({
  repo,
  base: 'main',
  landing: 'constellation/x/landing',
  branch: `constellation/x/${member}`,
  member,
});

beforeEach(() => {
  repo = mkdtempSync(path.join(os.tmpdir(), 'fd merge '));
  git('init', '-q', '-b', 'main');
  git('config', 'user.name', 't');
  git('config', 'user.email', 't@t');
  writeFileSync(path.join(repo, 'shared.txt'), 'one\n');
  git('add', '-A');
  git('commit', '-q', '-m', 'base');
  for (const b of ['api', 'web', 'clash']) git('branch', `constellation/x/${b}`);
  commitOn('constellation/x/api', 'api.txt', 'api\n');
  commitOn('constellation/x/api', 'shared.txt', 'api\n');
  commitOn('constellation/x/web', 'web.txt', 'web\n');
  commitOn('constellation/x/clash', 'shared.txt', 'clash\n');
  git('checkout', '-q', 'main');
  // An uncommitted change in the user's checkout, which a merge must never touch.
  writeFileSync(path.join(repo, 'shared.txt'), 'my local edit\n');
});

afterEach(() => rmSync(repo, { recursive: true, force: true }));

describe('MergeService', () => {
  it('merges members into a new landing branch and leaves the checkout and base alone', async () => {
    const merges = new MergeService();
    const mainBefore = git('rev-parse', 'main');
    expect(await merges.preview(target('api'))).toEqual({
      landing: 'constellation/x/landing',
      landingExists: false,
      commits: 2,
      conflicts: [],
    });

    const first = await merges.merge(target('api'));
    expect(first).toMatchObject({ merged: true, landing: 'constellation/x/landing' });
    const second = await merges.merge(target('web'));
    expect(second.merged).toBe(true);

    const landing = 'constellation/x/landing';
    expect(git('ls-tree', '--name-only', landing).split('\n').sort()).toEqual([
      'api.txt',
      'shared.txt',
      'web.txt',
    ]);
    expect(git('show', `${landing}:shared.txt`)).toBe('api');
    expect(git('log', '-1', '--format=%s', landing)).toBe(
      'Merge web (constellation/x/web) into constellation/x/landing',
    );
    expect(git('rev-list', '--parents', '-1', landing).split(' ')).toHaveLength(3);
    // The user's branch, checkout, and uncommitted edit are exactly as they were.
    expect(git('rev-parse', 'main')).toBe(mainBefore);
    expect(git('branch', '--show-current')).toBe('main');
    expect(git('status', '--porcelain')).toBe('M shared.txt');
    expect(git('ls-remote', '--heads', '.', landing)).toContain(landing);
  });

  it('stops at a conflict, naming the files, and merges nothing', async () => {
    const merges = new MergeService();
    await merges.merge(target('api'));
    const tip = git('rev-parse', 'constellation/x/landing');
    expect((await merges.preview(target('clash'))).conflicts).toEqual(['shared.txt']);
    const result = await merges.merge(target('clash'));
    expect(result).toMatchObject({ merged: false, conflicts: ['shared.txt'] });
    expect(git('rev-parse', 'constellation/x/landing')).toBe(tip);
  });

  it('says when a member has nothing new, and refuses a landing branch someone checked out', async () => {
    const merges = new MergeService();
    await merges.merge(target('api'));
    const again = await merges.merge(target('api'));
    expect(again).toMatchObject({ merged: false, conflicts: [] });
    if (!again.merged) expect(again.reason).toMatch(/nothing/);

    git('stash', '-q');
    git('checkout', '-q', 'constellation/x/landing');
    const busy = await merges.merge(target('web'));
    expect(busy.merged).toBe(false);
    if (!busy.merged) expect(busy.reason).toMatch(/checked out/);
  });

  it('runs approvals one at a time, so two at once both land', async () => {
    const merges = new MergeService();
    const [a, b] = await Promise.all([merges.merge(target('api')), merges.merge(target('web'))]);
    expect([a.merged, b.merged]).toEqual([true, true]);
    expect(git('ls-tree', '--name-only', 'constellation/x/landing')).toContain('web.txt');
    expect(git('ls-tree', '--name-only', 'constellation/x/landing')).toContain('api.txt');
  });

  it('refuses names that are not branches, and branches that do not exist', async () => {
    const merges = new MergeService();
    await expect(merges.merge({ ...target('api'), branch: '-x' })).rejects.toThrow(/valid branch/);
    await expect(merges.preview(target('ghost'))).rejects.toThrow(/not found/);
  });
});
