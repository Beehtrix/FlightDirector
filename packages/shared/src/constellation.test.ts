import { describe, expect, it } from 'vitest';
import {
  branchSlug,
  capFiles,
  constellationOverlaps,
  landingBranch,
  memberBranch,
  settingUp,
} from './constellation.js';
import { BranchName, FlightWorktree, MAX_TOUCHED } from './protocol.js';

describe('settingUp', () => {
  const working = { exit: null, status: 'working' };

  it('is a running turn with no edit and no commit yet', () => {
    expect(settingUp(working)).toBe(true);
    expect(settingUp({ ...working, touched: [], conflicts: [], merged: false })).toBe(true);
  });

  it('ends at the first edit, or the first commit anyone knows of', () => {
    expect(settingUp({ ...working, touched: ['src/a.ts'] })).toBe(false);
    expect(settingUp({ ...working, merged: true })).toBe(false);
    expect(settingUp({ ...working, conflicts: [{ with: null, files: ['a'] }] })).toBe(false);
    expect(settingUp(working, 2)).toBe(false);
  });

  it('never stands in for another status, or for an ended flight', () => {
    for (const status of ['starting', 'needs-you', 'done', 'idle', 'exited', 'error']) {
      expect(settingUp({ exit: null, status }), status).toBe(false);
    }
    expect(settingUp({ exit: { exitCode: 0 }, status: 'working' })).toBe(false);
  });
});

describe('branch names', () => {
  it('makes a branch git accepts from any member or mission name', () => {
    expect(branchSlug('API v1', 'member')).toBe('api-v1');
    expect(branchSlug('...', 'member')).toBe('member');
    // git refuses a branch whose name, or a part of it between slashes, ends in ".lock".
    expect(memberBranch('Refunds', 'notes.lock')).toBe('constellation/refunds/notes-lock');
    expect(landingBranch('Fix yarn.lock')).toBe('constellation/fix-yarn-lock/landing');
    for (const name of ['notes.lock', 'a.LOCK', '.lock', 'x..lock', 'landing', 'ok']) {
      expect(BranchName.safeParse(memberBranch(name, name)).success, name).toBe(true);
      expect(BranchName.safeParse(landingBranch(name)).success, name).toBe(true);
    }
  });

  it('refuses what git refuses in a part of a branch name', () => {
    for (const ok of ['main', 'feature/login', 'constellation/a.b/landing', 'v1.2', 'a/b.locked']) {
      expect(BranchName.safeParse(ok).success, ok).toBe(true);
    }
    for (const bad of [
      '-x',
      'a..b',
      'a//b',
      'a/',
      'a.',
      'a.lock',
      'a.lock/b',
      'a/.b',
      '.a',
      'a b',
      'a@{1}',
    ]) {
      expect(BranchName.safeParse(bad).success, bad).toBe(false);
    }
  });

  it("keeps a flight's worktree branch to a branch name, since it is read back from disk", () => {
    const worktree = { repo: 'C:\\r', path: 'C:\\.flights\\r\\a', branch: 'feature/a' };
    expect(FlightWorktree.safeParse(worktree).success).toBe(true);
    expect(FlightWorktree.safeParse({ ...worktree, branch: '--upload-pack=x' }).success).toBe(
      false,
    );
  });
});

describe('capFiles', () => {
  it('cuts a file list to what the protocol carries', () => {
    const files = capFiles([...Array.from({ length: MAX_TOUCHED + 1 }, () => 'a'), 'b']);
    expect(files).toHaveLength(MAX_TOUCHED);
    expect(capFiles(['x'.repeat(2000)])[0]).toHaveLength(1024);
  });
});

const c1 = { id: 'c1' };
const c2 = { id: 'c2' };

describe('constellationOverlaps', () => {
  it('finds files two members of one constellation both edited, ignoring case and slashes', () => {
    const map = constellationOverlaps([
      { id: 'api', constellation: c1, touched: ['src/Refund.ts', 'README.md', 'src/api.ts'] },
      { id: 'web', constellation: c1, touched: ['src\\refund.ts', 'web/form.tsx', 'README.md'] },
      { id: 'docs', constellation: c1, touched: ['README.md'] },
      { id: 'other', constellation: c2, touched: ['src/api.ts'] },
      { id: 'loose', touched: ['README.md'] },
    ]);
    expect(map.get('api')).toEqual([
      { file: 'src/Refund.ts', with: ['web'] },
      { file: 'README.md', with: ['web', 'docs'] },
    ]);
    expect(map.get('docs')).toEqual([{ file: 'README.md', with: ['api', 'web'] }]);
    expect(map.has('other')).toBe(false);
    expect(map.has('loose')).toBe(false);
  });

  it('does not count a file a member edited twice as an overlap with itself', () => {
    const map = constellationOverlaps([
      { id: 'api', constellation: c1, touched: ['a.ts', 'A.ts'] },
      { id: 'web', constellation: c1, touched: [] },
    ]);
    expect(map.size).toBe(0);
  });
});
