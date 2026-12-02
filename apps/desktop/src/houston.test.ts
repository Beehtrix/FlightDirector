import { describe, expect, it } from 'vitest';
import {
  circleBitmap,
  flightToast,
  missionToast,
  newlyBlocked,
  staleToasts,
  TRAY_FLIGHTS_MAX,
  trayFlightItems,
  traySummary,
} from './houston.js';

describe('staleToasts', () => {
  it("keeps a mission's toast while its news stands, whatever its Director is doing", () => {
    const plan = missionToast('m1:plan:api,web');
    // The Director is still working when its plan arrives, so it is in no flight list.
    expect(staleToasts([plan], [], ['m1:plan:api,web'])).toEqual([]);
    expect(staleToasts([plan], ['director'], [])).toEqual([plan]);
  });

  it("closes a flight's toast once the flight is in no list, and never mixes it with a mission's", () => {
    const held = [flightToast('a'), flightToast('b'), missionToast('a')];
    expect(staleToasts(held, ['a'], ['a'])).toEqual([flightToast('b')]);
    expect(staleToasts(held, ['b'], [])).toEqual([flightToast('a'), missionToast('a')]);
  });
});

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

  it('lists at most TRAY_FLIGHTS_MAX flights, needs-you first, and counts the rest', () => {
    const flights = (prefix: string, n: number) =>
      Array.from({ length: n }, (_, i) => ({ id: `${prefix}${i}`, name: `${prefix}${i}` }));
    const exact = trayFlightItems(flights('b', 4), flights('d', TRAY_FLIGHTS_MAX - 4));
    expect(exact).toHaveLength(TRAY_FLIGHTS_MAX);
    expect(exact.every((item) => item.id !== null)).toBe(true);

    const capped = trayFlightItems(flights('b', 4), flights('d', 20));
    expect(capped).toHaveLength(TRAY_FLIGHTS_MAX + 1);
    expect(capped.slice(0, 5).map((item) => item.id)).toEqual(['b0', 'b1', 'b2', 'b3', 'd0']);
    expect(capped.at(-1)).toEqual({ id: null, label: 'and 14 more' });

    const blockedOnly = trayFlightItems(flights('b', 12), flights('d', 3));
    expect(blockedOnly.slice(0, TRAY_FLIGHTS_MAX).every((item) => item.id?.startsWith('b'))).toBe(
      true,
    );
    expect(blockedOnly.at(-1)?.label).toBe('and 5 more');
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
