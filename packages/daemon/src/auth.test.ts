import { describe, expect, it } from 'vitest';
import { generateToken, requestToken, tokensMatch } from './auth.js';

describe('generateToken', () => {
  it('returns 64 hex chars and differs per call', () => {
    const t = generateToken();
    expect(t).toMatch(/^[0-9a-f]{64}$/);
    expect(generateToken()).not.toBe(t);
  });
});

describe('tokensMatch', () => {
  it('matches only the exact token', () => {
    expect(tokensMatch('abc', 'abc')).toBe(true);
    expect(tokensMatch('abc', 'abd')).toBe(false);
    expect(tokensMatch('abc', 'abcd')).toBe(false);
    expect(tokensMatch('abc', '')).toBe(false);
    expect(tokensMatch('abc', null)).toBe(false);
  });
});

describe('requestToken', () => {
  it('reads a bearer header', () => {
    expect(requestToken({ authorization: 'Bearer xyz' }, '/flights')).toBe('xyz');
  });

  it('reads the token query parameter', () => {
    expect(requestToken({}, '/ws?token=xyz')).toBe('xyz');
  });

  it('returns null when absent or not a bearer scheme', () => {
    expect(requestToken({}, '/ws')).toBeNull();
    expect(requestToken({ authorization: 'Basic xyz' }, '/flights')).toBeNull();
    expect(requestToken({}, undefined)).toBeNull();
  });
});
