import { type FlightInfo, MAX_FLIGHT_ORDER } from '@fd/shared';
import { describe, expect, it } from 'vitest';
import { arrangeFlights, type ListChoice } from './flightList';
import {
  dropPlace,
  listOrder,
  movedOrder,
  moveId,
  orderFlights,
  replacedInOrder,
  stepPlace,
} from './flightOrder';

const flight = (id: string, over: Partial<FlightInfo> = {}): FlightInfo => ({
  id,
  cwd: `C:\\Users\\Jane Doe\\work\\${id}`,
  args: [],
  pid: 1,
  exit: null,
  status: 'idle',
  statusSince: 0,
  sessionId: null,
  hasConversation: false,
  muted: false,
  notice: null,
  name: null,
  color: '#4e94ce',
  worktree: null,
  stopped: false,
  crashSeen: false,
  hooksMissing: false,
  promptPending: false,
  ...over,
});
const ended = (id: string) => flight(id, { status: 'exited', exit: { exitCode: 0 } });
const mission = { id: 'm1', name: 'Checkout' };
const BY_START: ListChoice = { sort: 'start', query: '', status: null };

const flights = [
  flight('a'),
  flight('m-dir', { constellation: mission }),
  ended('x'),
  flight('b'),
  flight('m-api', { constellation: mission }),
  flight('c'),
  ended('y'),
];
const listing = arrangeFlights(flights, BY_START);
const loose = (l: ReturnType<typeof arrangeFlights>) =>
  l.entries.flatMap((e) => (e.group ? [] : [e.flight.id]));

describe('orderFlights', () => {
  const abc = [{ id: 'a' }, { id: 'b' }, { id: 'c' }];
  const ids = (order?: string[]) => orderFlights(abc, order).map((f) => f.id);

  it('keeps the start order with no saved order', () => {
    expect(ids()).toEqual(['a', 'b', 'c']);
    expect(ids([])).toEqual(['a', 'b', 'c']);
  });

  it('puts the listed flights first as listed, then the rest as they started', () => {
    expect(ids(['c', 'a'])).toEqual(['c', 'a', 'b']);
    expect(ids(['b'])).toEqual(['b', 'a', 'c']);
  });

  it('ignores ids of flights that are gone', () => {
    expect(ids(['gone', 'c', 'also-gone', 'a'])).toEqual(['c', 'a', 'b']);
  });
});

describe('moveId', () => {
  const ids = ['a', 'b', 'c', 'd'];

  it('moves an id to just before or just after another', () => {
    expect(moveId(ids, 'd', 'a', false)).toEqual(['d', 'a', 'b', 'c']);
    expect(moveId(ids, 'a', 'c', true)).toEqual(['b', 'c', 'a', 'd']);
    expect(moveId(ids, 'a', 'c', false)).toEqual(['b', 'a', 'c', 'd']);
    expect(moveId(ids, 'c', 'b', false)).toEqual(['a', 'c', 'b', 'd']);
  });

  it('changes nothing for an id it does not have, or onto itself', () => {
    expect(moveId(ids, 'z', 'a', false)).toEqual(ids);
    expect(moveId(ids, 'a', 'z', true)).toEqual(ids);
    expect(moveId(ids, 'b', 'b', true)).toEqual(ids);
  });
});

describe('arrangeFlights with a saved order', () => {
  it('orders the flights in no constellation, and the Ended group, while sorted by start', () => {
    const ordered = arrangeFlights(flights, BY_START, undefined, ['y', 'c', 'a', 'x']);
    expect(loose(ordered)).toEqual(['c', 'a', 'b']);
    expect(ordered.ended.map((f) => f.id)).toEqual(['y', 'x']);
  });

  it('leaves a mission a block at the top, its members as they started', () => {
    const ordered = arrangeFlights(flights, BY_START, undefined, ['c', 'm-api', 'm-dir']);
    const first = ordered.entries[0];
    expect(first?.group?.constellation.id).toBe('m1');
    expect(first?.group && first.shown.map((f) => f.id)).toEqual(['m-dir', 'm-api']);
    expect(loose(ordered)).toEqual(['c', 'a', 'b']);
  });

  it('is not used while the list is sorted by status', () => {
    const byStatus = arrangeFlights(flights, { ...BY_START, sort: 'status' }, undefined, [
      'c',
      'a',
    ]);
    expect(loose(byStatus)).toEqual(['a', 'b', 'c']);
  });
});

describe('dropPlace', () => {
  it('lands before a row over its top half and after it over its bottom half', () => {
    expect(dropPlace(listing, 'c', 'a', false)).toEqual({ target: 'a', after: false });
    expect(dropPlace(listing, 'a', 'c', true)).toEqual({ target: 'c', after: true });
    expect(dropPlace(listing, 'a', 'c', false)).toEqual({ target: 'c', after: false });
  });

  it('is null where the flight would not move', () => {
    expect(dropPlace(listing, 'a', 'a', true)).toBeNull();
    expect(dropPlace(listing, 'a', 'b', false)).toBeNull();
    expect(dropPlace(listing, 'b', 'a', true)).toBeNull();
  });

  it('keeps a flight in its own group: running flights, or the Ended group', () => {
    expect(dropPlace(listing, 'a', 'x', false)).toBeNull();
    expect(dropPlace(listing, 'x', 'a', false)).toBeNull();
    expect(dropPlace(listing, 'y', 'x', false)).toEqual({ target: 'x', after: false });
  });

  it('never moves a mission member, and never lands a flight in a mission', () => {
    expect(dropPlace(listing, 'm-api', 'm-dir', false)).toBeNull();
    expect(dropPlace(listing, 'm-api', 'a', false)).toBeNull();
    expect(dropPlace(listing, 'a', 'm-dir', true)).toBeNull();
  });

  it('works among the rows a filter leaves', () => {
    const some = [flight('a'), flight('b', { status: 'working' }), flight('c')];
    const filtered = arrangeFlights(some, { ...BY_START, status: 'idle' });
    expect(loose(filtered)).toEqual(['a', 'c']);
    expect(dropPlace(filtered, 'a', 'c', true)).toEqual({ target: 'c', after: true });
    expect(dropPlace(filtered, 'c', 'a', true)).toBeNull();
    expect(dropPlace(filtered, 'a', 'b', true)).toBeNull();
  });
});

describe('stepPlace', () => {
  it('moves past the row above or below', () => {
    expect(stepPlace(listing, 'b', -1)).toEqual({ target: 'a', after: false });
    expect(stepPlace(listing, 'b', 1)).toEqual({ target: 'c', after: true });
    expect(stepPlace(listing, 'y', -1)).toEqual({ target: 'x', after: false });
  });

  it('is null at an end of its group, and for a mission member', () => {
    expect(stepPlace(listing, 'a', -1)).toBeNull();
    expect(stepPlace(listing, 'c', 1)).toBeNull();
    expect(stepPlace(listing, 'x', -1)).toBeNull();
    expect(stepPlace(listing, 'm-api', -1)).toBeNull();
  });
});

describe('movedOrder', () => {
  it('saves every flight in no constellation in its new order', () => {
    expect(movedOrder(flights, undefined, 'c', { target: 'a', after: false })).toEqual([
      'c',
      'a',
      'x',
      'b',
      'y',
    ]);
  });

  it('builds on the saved order and drops flights that are gone', () => {
    const saved = ['gone', 'c', 'a'];
    expect(movedOrder(flights, saved, 'b', { target: 'c', after: true })).toEqual([
      'c',
      'b',
      'a',
      'x',
      'y',
    ]);
  });

  it('moves past a row a filter hides only as far as the row it was dropped on', () => {
    // Shown: a and c (b is filtered out). a dropped after c lands after c, b stays before it.
    expect(movedOrder(flights, undefined, 'a', { target: 'c', after: true })).toEqual([
      'x',
      'b',
      'c',
      'a',
      'y',
    ]);
  });

  it('keeps at most MAX_FLIGHT_ORDER ids', () => {
    const many = Array.from({ length: MAX_FLIGHT_ORDER + 5 }, (_, i) => flight(`f${i}`));
    const saved = movedOrder(many, undefined, 'f3', { target: 'f0', after: false });
    expect(saved).toHaveLength(MAX_FLIGHT_ORDER);
    expect(saved.slice(0, 2)).toEqual(['f3', 'f0']);
  });
});

describe('replacedInOrder (#239)', () => {
  it('gives a resumed flight the place of the one it replaces', () => {
    expect(replacedInOrder(['a', 'old', 'b'], 'old', 'new')).toEqual(['a', 'new', 'b']);
    expect(replacedInOrder(['a', 'b'], 'old', 'new')).toBeNull();
    expect(replacedInOrder(undefined, 'old', 'new')).toBeNull();
  });
});

describe('listOrder (#239)', () => {
  it('puts constellations first, then the rest in the dragged order', () => {
    const member = { ...flight('m'), constellation: { id: 'c1', name: 'Checkout' } };
    const all = [flight('a'), member, flight('b'), flight('c')];
    expect(listOrder(all, ['c', 'a']).map((f) => f.id)).toEqual(['m', 'c', 'a', 'b']);
  });
});
