import type { GitSummary } from '@fd/shared';
import { describe, expect, it } from 'vitest';
import { reviewItems } from './review';

const summary = {
  status: {
    branch: 'fd/api',
    detached: false,
    upstream: null,
    ahead: 0,
    behind: 0,
    staged: [{ path: 'src/a.ts', kind: 'renamed', origPath: 'src/old.ts' }],
    unstaged: [{ path: 'docs/b.md', kind: 'modified' }],
  },
  mergeBase: 'abc1234',
  branchFiles: [{ path: 'src/c.ts', kind: 'added' }],
} as unknown as GitSummary;

describe('reviewItems (#262)', () => {
  it('lists the staged files, then those not staged, each with its diff', () => {
    expect(reviewItems(summary, 'changes').map((i) => [i.key, i.spec, i.label])).toEqual([
      ['staged:src/a.ts', { kind: 'staged', path: 'src/a.ts', origPath: 'src/old.ts' }, 'staged'],
      ['unstaged:docs/b.md', { kind: 'unstaged', path: 'docs/b.md' }, 'not staged'],
    ]);
  });

  it("lists the branch's files against its merge base, and none without one", () => {
    expect(reviewItems(summary, 'branch').map((i) => i.spec)).toEqual([
      { kind: 'branch', base: 'abc1234', path: 'src/c.ts', origPath: undefined },
    ]);
    expect(reviewItems({ ...summary, mergeBase: null } as GitSummary, 'branch')).toEqual([]);
  });
});
