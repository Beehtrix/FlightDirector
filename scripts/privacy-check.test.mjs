import { describe, expect, it } from 'vitest';
import { findPersonalDetails } from './privacy-check.mjs';

const matches = (text) => findPersonalDetails(text).map((f) => f.match);

describe('findPersonalDetails', () => {
  it('allows example addresses, git ssh users, no-reply addresses, and URL userinfo', () => {
    const text = [
      'jane.doe+work@example.co.uk and test@example.com',
      'git@github.com:acme/app.git',
      'Co-Authored-By: Claude <noreply@anthropic.com>',
      '1+someone@users.noreply.github.com',
      'https://ghp_token@github.com/acme/app',
    ].join('\n');
    expect(matches(text)).toEqual([]);
  });

  it('finds a real-looking address, with its line', () => {
    expect(findPersonalDetails('a\nmail someone.real@gmail.com today')).toEqual([
      { line: 2, match: 'someone.real@gmail.com' },
    ]);
  });

  it('allows the fictional Jane and placeholders in home folders, in every spelling', () => {
    const text = [
      'C:\\Users\\Jane\\repo',
      'C:\\\\Users\\\\Jane\\\\repo',
      'C:/Users/Jane%20Doe/x',
      'C:\\Users\\Jane Doe\\repo',
      'c:\\users\\jane',
      'C:\\Users\\JANEDO~1\\AppData',
      'C:\\Users\\<you>\\AppData',
      '/home/jane/x',
    ].join('\n');
    expect(matches(text)).toEqual([]);
  });

  it('finds any other home folder', () => {
    expect(matches('C:\\Users\\bob\\x')).toEqual(['C:\\Users\\bob']);
    expect(matches('"D:/Users/alice.smith/x"')).toEqual(['D:/Users/alice.smith']);
    expect(matches('/Users/carol/Library')).toEqual(['/Users/carol']);
  });
});
