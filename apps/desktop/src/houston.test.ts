import { describe, expect, it } from 'vitest';
import { circleBitmap, newlyBlocked, trayFlightItems, traySummary } from './houston.js';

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

  it('counts finished flights too', () => {
    expect(traySummary(2, 0, 2)).toBe('2 flights, 2 finished');
    expect(traySummary(3, 1, 1)).toBe('3 flights, 1 needs you, 1 finished');
  });
});

describe('trayFlightItems', () => {
  it('lists flights that need you, then finished ones', () => {
    expect(trayFlightItems([{ id: 'a', name: 'api' }], [{ id: 'b', name: 'web' }])).toEqual([
      { id: 'a', label: 'api needs you' },
      { id: 'b', label: 'web finished' },
    ]);
    expect(trayFlightItems([], [])).toEqual([]);
  });

  it('doubles & so Windows does not read it as a shortcut marker', () => {
    expect(trayFlightItems([], [{ id: 'a', name: 'R&D & co' }])[0]?.label).toBe(
      'R&&D && co finished',
    );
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
