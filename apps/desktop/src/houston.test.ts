import { describe, expect, it } from 'vitest';
import { circleBitmap, newlyBlocked } from './houston.js';

describe('newlyBlocked', () => {
  const a = { id: 'a', name: 'repo-a', notice: 'Allow Bash?' };
  const b = { id: 'b', name: 'repo-b', notice: null };

  it('returns flights that were not blocked last time', () => {
    expect(newlyBlocked(new Set(), [a, b])).toEqual([a, b]);
    expect(newlyBlocked(new Set(['a']), [a, b])).toEqual([b]);
    expect(newlyBlocked(new Set(['a', 'b']), [a])).toEqual([]);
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
