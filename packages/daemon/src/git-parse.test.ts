import { describe, expect, it } from 'vitest';
import { parseLog, parseNameStatus, parseStatus } from './git-parse.js';

const NUL = '\0';

describe('parseStatus', () => {
  it('reads branch, upstream, ahead/behind, and each kind of change', () => {
    const out = [
      '# branch.oid 1234567890abcdef1234567890abcdef12345678',
      '# branch.head feat/panel',
      '# branch.upstream origin/feat/panel',
      '# branch.ab +2 -1',
      '1 M. N... 100644 100644 100644 aaa bbb src/staged only.ts',
      '1 .M N... 100644 100644 100644 aaa bbb src/unstaged.ts',
      '1 MM N... 100644 100644 100644 aaa bbb both.ts',
      '1 A. N... 000000 100644 100644 000 bbb added.ts',
      '1 .D N... 100644 100644 000000 aaa aaa gone.ts',
      '2 R. N... 100644 100644 100644 aaa bbb R100 new name.ts',
      'old name.ts',
      'u UU N... 100644 100644 100644 100644 aaa bbb ccc conflict.ts',
      '? notes/untracked file.md',
      '',
    ].join(NUL);

    expect(parseStatus(out)).toEqual({
      branch: 'feat/panel',
      detached: false,
      upstream: 'origin/feat/panel',
      ahead: 2,
      behind: 1,
      staged: [
        { path: 'src/staged only.ts', kind: 'modified' },
        { path: 'both.ts', kind: 'modified' },
        { path: 'added.ts', kind: 'added' },
        { path: 'new name.ts', kind: 'renamed', origPath: 'old name.ts' },
      ],
      unstaged: [
        { path: 'src/unstaged.ts', kind: 'modified' },
        { path: 'both.ts', kind: 'modified' },
        { path: 'gone.ts', kind: 'deleted' },
        { path: 'conflict.ts', kind: 'conflicted' },
        { path: 'notes/untracked file.md', kind: 'untracked' },
      ],
    });
  });

  it('handles a detached head, no upstream, and a new repo', () => {
    const detached = ['# branch.oid abc', '# branch.head (detached)', ''].join(NUL);
    expect(parseStatus(detached)).toMatchObject({
      branch: null,
      detached: true,
      upstream: null,
      ahead: 0,
      behind: 0,
    });
    const fresh = ['# branch.oid (initial)', '# branch.head main', ''].join(NUL);
    expect(parseStatus(fresh)).toMatchObject({ branch: 'main', staged: [], unstaged: [] });
  });
});

describe('parseLog', () => {
  it('splits records and fields', () => {
    const US = '\x1f';
    const RS = '\x1e';
    const out =
      ['a'.repeat(40), 'aaaaaaa', 'Jane Doe', '1700000000', 'feat: add panel'].join(US) +
      RS +
      '\n' +
      ['b'.repeat(40), 'bbbbbbb', 'Sam', '1690000000', 'fix: a | b'].join(US) +
      RS;
    expect(parseLog(out)).toEqual([
      {
        sha: 'a'.repeat(40),
        short: 'aaaaaaa',
        author: 'Jane Doe',
        time: 1700000000000,
        subject: 'feat: add panel',
      },
      {
        sha: 'b'.repeat(40),
        short: 'bbbbbbb',
        author: 'Sam',
        time: 1690000000000,
        subject: 'fix: a | b',
      },
    ]);
    expect(parseLog('')).toEqual([]);
  });
});

describe('parseNameStatus', () => {
  it('reads a commit file list from diff-tree -z --name-status', () => {
    const out = [
      'M',
      'src/a.ts',
      'A',
      'b c.ts',
      'D',
      'old.ts',
      'R087',
      'from.ts',
      'to.ts',
      '',
    ].join(NUL);
    expect(parseNameStatus(out)).toEqual([
      { path: 'src/a.ts', kind: 'modified' },
      { path: 'b c.ts', kind: 'added' },
      { path: 'old.ts', kind: 'deleted' },
      { path: 'to.ts', kind: 'renamed', origPath: 'from.ts' },
    ]);
  });
});
