import { describe, expect, it } from 'vitest';
import { circleBitmap, newlyBlocked, traySummary } from './houston.js';

describe('newlyBlocked', () => {
  const a = { id: 'a', name: 'repo-a', notice: 'Allow Bash?' };
  const b = { id: 'b', name: 'repo-b', notice: null };

  it('returns flights that were not blocked last time', () => {
    expect(newlyBlocked(new Set(), [a, b])).toEqual([a, b]);
    expect(newlyBlocked(new Set(['a']), [a, b])).toEqual([b]);
    expect(newlyBlocked(new Set(['a', 'b']), [a])).toEqual([]);
  });
});

describe('traySummary', () => {
  it('counts running flights and the ones that need you', () => {
    expect(traySummary(0, 0)).toBe('No flights');
    expect(traySummary(1, 0)).toBe('1 flight');
    expect(traySummary(3, 1)).toBe('3 flights, 1 needs you');
    expect(traySummary(8, 2)).toBe('8 flights, 2 need you');
  });
});

describe('circleBitmap', () => {
  const RED = [241, 76, 76] as const;

  it('is BGRA, size*size*4 bytes, filled in the middle and clear in the corners', () => {
    const size = 16;
    const bmp = circleBitmap(size, RED);
    expect(bmp.length).toBe(size * size * 4);
    const at = (x: number, y: number) => [
      ...bmp.subarray((y * size + x) * 4, (y * size + x) * 4 + 4),
    ];
    expect(at(8, 8)).toEqual([76, 76, 241, 255]);
    expect(at(0, 0)[3]).toBe(0);
  });
});
