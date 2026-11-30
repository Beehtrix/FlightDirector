// Runs the git service against a real temporary repository, so the parsers are checked against
// the output of the installed git, not only hand-written samples.
import { execFileSync } from 'node:child_process';
import { mkdtemp, rm, symlink, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { checkRelative, GitError, GitService, inside } from './git.js';

let repo: string;
const git = (...args: string[]) =>
  execFileSync('git', ['-c', 'user.name=Test', '-c', 'user.email=test@example.com', ...args], {
    cwd: repo,
    encoding: 'utf8',
  });

beforeAll(async () => {
  repo = await mkdtemp(path.join(os.tmpdir(), 'fd git repo '));
  git('init', '-q', '-b', 'main');
  await writeFile(path.join(repo, 'a.txt'), 'one\n');
  await writeFile(path.join(repo, 'old name.txt'), 'rename me\n');
  git('add', '.');
  git('commit', '-q', '-m', 'first');
  git('checkout', '-q', '-b', 'feat/panel');
  await writeFile(path.join(repo, 'a.txt'), 'one\ntwo\n');
  git('commit', '-q', '-am', 'feat: two');
  // Staged: an edit and a rename. Unstaged: a further edit. Untracked: a new file.
  await writeFile(path.join(repo, 'a.txt'), 'one\ntwo\nthree\n');
  git('add', 'a.txt');
  git('mv', 'old name.txt', 'new name.txt');
  await writeFile(path.join(repo, 'a.txt'), 'one\ntwo\nthree\nfour\n');
  await writeFile(path.join(repo, 'notes.md'), 'hello\n');
});

afterAll(async () => {
  await rm(repo, { recursive: true, force: true });
});

describe('GitService', () => {
  const svc = new GitService();

  it('returns null outside a repository', async () => {
    // The temp folder may sit inside a repo (a home folder under git); stop git from looking up.
    const lonely = await mkdtemp(path.join(os.tmpdir(), 'fd no repo '));
    const before = process.env.GIT_CEILING_DIRECTORIES;
    process.env.GIT_CEILING_DIRECTORIES = path.dirname(lonely);
    try {
      expect(await svc.summary(lonely)).toBeNull();
    } finally {
      if (before === undefined) delete process.env.GIT_CEILING_DIRECTORIES;
      else process.env.GIT_CEILING_DIRECTORIES = before;
      await rm(lonely, { recursive: true, force: true });
    }
  });

  it('summarizes branch, changes, and the commits not on main', async () => {
    const s = await svc.summary(repo);
    expect(s?.status).toMatchObject({ branch: 'feat/panel', detached: false, upstream: null });
    expect(s?.status.staged).toEqual(
      expect.arrayContaining([
        { path: 'a.txt', kind: 'modified' },
        { path: 'new name.txt', kind: 'renamed', origPath: 'old name.txt' },
      ]),
    );
    expect(s?.status.unstaged).toEqual([
      { path: 'a.txt', kind: 'modified' },
      { path: 'notes.md', kind: 'untracked' },
    ]);
    expect(s?.base).toBe('main');
    expect(s?.ahead).toBe(true);
    expect(s?.commits.map((c) => c.subject)).toEqual(['feat: two']);
  });

  it('gives both sides of unstaged, staged, and commit diffs', async () => {
    const s = await svc.summary(repo);
    const root = s?.root as string;
    expect(await svc.diff(root, { kind: 'unstaged', path: 'a.txt' })).toEqual({
      original: { text: 'one\ntwo\nthree\n' },
      modified: { text: 'one\ntwo\nthree\nfour\n' },
    });
    expect(await svc.diff(root, { kind: 'staged', path: 'a.txt' })).toEqual({
      original: { text: 'one\ntwo\n' },
      modified: { text: 'one\ntwo\nthree\n' },
    });
    expect(
      await svc.diff(root, { kind: 'staged', path: 'new name.txt', origPath: 'old name.txt' }),
    ).toEqual({ original: { text: 'rename me\n' }, modified: { text: 'rename me\n' } });
    expect(await svc.diff(root, { kind: 'unstaged', path: 'notes.md' })).toEqual({
      original: { text: '' },
      modified: { text: 'hello\n' },
    });

    const sha = s?.commits[0]?.sha as string;
    expect(await svc.commitFiles(root, sha)).toEqual([{ path: 'a.txt', kind: 'modified' }]);
    expect(await svc.diff(root, { kind: 'commit', sha, path: 'a.txt' })).toEqual({
      original: { text: 'one\n' },
      modified: { text: 'one\ntwo\n' },
    });
  });

  it('refuses paths outside the repo and bad commit ids', async () => {
    const root = (await svc.root(repo)) as string;
    await expect(svc.diff(root, { kind: 'unstaged', path: '../secret' })).rejects.toThrow(GitError);
    await expect(svc.commitFiles(root, 'HEAD; rm')).rejects.toThrow(GitError);
    for (const bad of ['C:\\Windows\\win.ini', '/etc/passwd', 'a/../../b', '']) {
      expect(() => checkRelative(bad)).toThrow(GitError);
    }
    expect(() => checkRelative('src/dir with space/file.ts')).not.toThrow();
  });

  it('never follows a link out of the repo for an unstaged diff', async () => {
    const root = (await svc.root(repo)) as string;
    const outside = await mkdtemp(path.join(os.tmpdir(), 'fd git outside '));
    await writeFile(path.join(outside, 'secret.txt'), 'top secret\n');
    // A junction needs no admin rights on Windows.
    await symlink(outside, path.join(repo, 'escape'), 'junction');
    try {
      await expect(svc.diff(root, { kind: 'unstaged', path: 'escape/secret.txt' })).rejects.toThrow(
        /outside/,
      );
    } finally {
      await rm(path.join(repo, 'escape'), { force: true, recursive: false }).catch(() => {});
      await rm(outside, { recursive: true, force: true });
    }
  });
});

describe('inside', () => {
  it('works for a drive root and does not match a sibling with the same prefix', () => {
    const driveRoot = path.parse(os.tmpdir()).root;
    expect(inside(driveRoot, path.join(driveRoot, 'repo', 'a.txt'))).toBe(true);
    expect(inside(driveRoot, driveRoot)).toBe(true);
    const repoDir = path.join(driveRoot, 'repo');
    expect(inside(repoDir, path.join(driveRoot, 'repo two', 'a.txt'))).toBe(false);
    expect(inside(repoDir, path.join(driveRoot, 'other'))).toBe(false);
    expect(inside(repoDir, path.join(repoDir, '..notes.md'))).toBe(true);
    expect(inside(repoDir, path.join(repoDir, '..', 'x'))).toBe(false);
  });
});
