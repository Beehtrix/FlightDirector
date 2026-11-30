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
  });

  it('shows older dates in local time, in any time zone', () => {
    // Late evening local time, which is already the next day in UTC west of Greenwich.
    const then = new Date(2026, 9, 20, 23, 30).getTime();
    expect(relativeTime(then, new Date(2026, 10, 29, 12).getTime())).toBe('Oct 20, 2026');
    const early = new Date(2026, 9, 21, 0, 30).getTime();
    expect(relativeTime(early, new Date(2026, 10, 29, 12).getTime())).toBe('Oct 21, 2026');
  });

  it('treats the future as just now (clock skew)', () => {
    expect(relativeTime(now + 60_000, now)).toBe('just now');
  });
});
