import { describe, expect, it } from 'vitest';
import { relativeTime } from './time';

describe('relativeTime', () => {
  const now = Date.UTC(2026, 10, 29, 12, 0, 0);
  const ago = (s: number) => now - s * 1000;

  it('reads like a commit list', () => {
    expect(relativeTime(ago(5), now)).toBe('just now');
    expect(relativeTime(ago(90), now)).toBe('1 min ago');
    expect(relativeTime(ago(60 * 59), now)).toBe('59 min ago');
    expect(relativeTime(ago(3600 * 2), now)).toBe('2 h ago');
    expect(relativeTime(ago(86400), now)).toBe('yesterday');
    expect(relativeTime(ago(86400 * 6), now)).toBe('6 days ago');
    expect(relativeTime(ago(86400 * 40), now)).toBe('Oct 20, 2026');
  });

  it('treats the future as just now (clock skew)', () => {
    expect(relativeTime(now + 60_000, now)).toBe('just now');
  });
});
