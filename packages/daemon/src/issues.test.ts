import { MAX_ISSUES } from '@fd/shared';
import { describe, expect, it } from 'vitest';
import { parseIssues } from './issues.js';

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
