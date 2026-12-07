import type { GitSummary } from '@fd/shared';
import { describe, expect, it } from 'vitest';
import { reviewItems, reviewPrompt } from './review';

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

describe('reviewPrompt (#301)', () => {
  it('lists each comment with its place, quoted lines, and what to change', () => {
    const text = reviewPrompt([
      { path: 'src/a.ts', start: 12, end: 14, quote: 'one\ntwo\nthree', text: ' Use a map. ' },
      { path: 'README.md', start: 3, end: 3, quote: '# Title', text: 'Say what it does.' },
    ]);
    expect(text).toBe(
      [
        'Review comments on your changes (2):',
        '',
        '1. src/a.ts:12-14',
        '   > one',
        '   > two',
        '   > three',
        '   Use a map.',
        '',
        '2. README.md:3',
        '   > # Title',
        '   Say what it does.',
        '',
        'Please address each one.',
      ].join('\n'),
    );
  });

  it('cuts a long quote', () => {
    const quote = Array.from({ length: 20 }, (_, i) => `line ${i}`).join('\n');
    const text = reviewPrompt([{ path: 'a.ts', start: 1, end: 20, quote, text: 'Shorter.' }]);
    expect(text).toContain('   > line 11');
    expect(text).not.toContain('   > line 12');
    expect(text).toContain('   > ... (8 more lines)');
  });
});
