import { MAX_ISSUES } from '@fd/shared';
import { describe, expect, it } from 'vitest';
import { ISSUE_BODY_CHARS, MAX_ISSUE_ROWS, parseIssueDetail, parseIssues } from './issues.js';

describe('parseIssues', () => {
  it('keeps number and title, and leaves out rows that do not fit', () => {
    const json = JSON.stringify([
      { number: 332, title: 'Start a flight from a GitHub issue' },
      { number: 0, title: 'zero' },
      { number: 'x', title: 'not a number' },
      { number: 7 },
      { number: 5, title: 'Five', extra: true },
    ]);
    expect(parseIssues(json)).toEqual([
      { number: 332, title: 'Start a flight from a GitHub issue' },
      { number: 5, title: 'Five' },
    ]);
  });

  it('is empty for anything but an array, and holds at most MAX_ISSUES', () => {
    expect(parseIssues('{}')).toEqual([]);
    const many = Array.from({ length: MAX_ISSUES + 5 }, (_, i) => ({ number: i + 1, title: 't' }));
    expect(parseIssues(JSON.stringify(many))).toHaveLength(MAX_ISSUES);
  });
});

describe('issues for the Assistant', () => {
  it('keeps each issue its labels, and reads as many as asked up to 100', () => {
    const json = JSON.stringify([
      { number: 3, title: 'Refunds fail', labels: [{ name: 'bug' }, { name: 'p1' }, { id: 1 }] },
    ]);
    expect(parseIssues(json)).toEqual([
      { number: 3, title: 'Refunds fail', labels: ['bug', 'p1'] },
    ]);
    const many = Array.from({ length: 150 }, (_, i) => ({ number: i + 1, title: `#${i}` }));
    expect(parseIssues(JSON.stringify(many), MAX_ISSUE_ROWS)).toHaveLength(100);
  });

  it('reads one issue, with its body cut to 4000 characters', () => {
    const json = JSON.stringify({
      number: 7,
      title: 'Crash on save',
      state: 'OPEN',
      labels: [{ name: 'bug' }],
      assignees: [{ login: 'jane' }],
      body: 'y'.repeat(9000),
    });
    const detail = parseIssueDetail(json);
    expect(detail).toMatchObject({
      number: 7,
      state: 'OPEN',
      labels: ['bug'],
      assignees: ['jane'],
    });
    expect(detail?.body).toHaveLength(ISSUE_BODY_CHARS);
    expect(parseIssueDetail('null')).toBeNull();
    expect(parseIssueDetail(JSON.stringify({ title: 'no number' }))).toBeNull();
  });
});
