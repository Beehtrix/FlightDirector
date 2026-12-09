import { describe, expect, it } from 'vitest';
import { trimChars } from './trim.js';

describe('trimChars', () => {
  it('trims the given characters from both ends only', () => {
    expect(trimChars('//a/b//', '/')).toBe('a/b');
    expect(trimChars('-.x-y.-', '-.')).toBe('x-y');
    expect(trimChars('----', '-')).toBe('');
    expect(trimChars('', '-')).toBe('');
    expect(trimChars('abc', '/')).toBe('abc');
  });

  it('stays fast on a long run that is not at the end', () => {
    const text = `a${'/'.repeat(200_000)}b`;
    const start = performance.now();
    expect(trimChars(text, '/')).toBe(text);
    expect(performance.now() - start).toBeLessThan(100);
  });
});
