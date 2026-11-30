import { describe, expect, it } from 'vitest';
import { mixedLineEndings } from './lineEndings';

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
