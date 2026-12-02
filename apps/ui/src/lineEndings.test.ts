import { describe, expect, it } from 'vitest';
import { lockReason, mixedLineEndings } from './lineEndings';

describe('lockReason', () => {
  it('locks a file that is not UTF-8 or mixes line endings, and nothing else', () => {
    expect(lockReason('caf�\r\n', true)).toMatch(/not UTF-8/);
    expect(lockReason('a\r\nb\n')).toMatch(/mixes line endings/);
    expect(lockReason('a\r\nb\r\n')).toBeNull();
  });
});

describe('mixedLineEndings', () => {
  it('is false for one style or none', () => {
    for (const text of ['', 'one line', 'a\r\nb\r\n', 'a\nb\n', '\na', 'a\rb\r', '﻿w\r\n']) {
      expect(mixedLineEndings(text)).toBe(false);
    }
  });

  it('is true when styles mix', () => {
    for (const text of ['a\r\nb\n', '\nb\r\n', 'a\rb\n', 'a\r\nb\rc']) {
      expect(mixedLineEndings(text)).toBe(true);
    }
  });
});
