// The order the user drags the sidebar's flights into (docs/SPEC.md, Layouts; #208), kept pure so
// it can be tested. The order is a list of flight ids in layouts.json, used while the list is
// sorted by start. Only flights in no constellation move: a mission stays a block, its Director
// first and its members as they started.

import { type FlightInfo, MAX_FLIGHT_ORDER } from '@fd/shared';
import type { FlightListing } from './flightList';

/**
 * Flights in the saved order: those it lists first, as it lists them, then the rest as they were
 * (as they started). Ids of flights that are gone are ignored.
 */
export function orderFlights<T extends { id: string }>(
  flights: readonly T[],
  order: readonly string[] | undefined,
): T[] {
  if (!order || order.length === 0) return [...flights];
  const at = new Map(order.map((id, i) => [id, i]));
  const place = (f: T) => at.get(f.id) ?? order.length;
  return [...flights].sort((a, b) => place(a) - place(b));
}

/** `ids` with `id` moved to just before or just after `target`. Unchanged when either is missing. */
export function moveId(
  ids: readonly string[],
  id: string,
  target: string,
  after: boolean,
): string[] {
  if (id === target || !ids.includes(id) || !ids.includes(target)) return [...ids];
  const rest = ids.filter((x) => x !== id);
  const i = rest.indexOf(target) + (after ? 1 : 0);
  return [...rest.slice(0, i), id, ...rest.slice(i)];
}

/** Where a moved flight lands: just before or just after another flight's row. */
export interface DropPlace {
  target: string;
  after: boolean;
}

/**
 * The flights a flight can be moved among, as they show: the flights in no constellation, or the
 * Ended group for one that has ended. Null for a constellation's member, which does not move.
 */
function siblings(listing: FlightListing, flightId: string): string[] | null {
  const loose = listing.entries.flatMap((e) => (e.group ? [] : [e.flight.id]));
  if (loose.includes(flightId)) return loose;
  const ended = listing.ended.map((f) => f.id);
  return ended.includes(flightId) ? ended : null;
}

/**
 * Where a flight dragged over another's row would land: before it over its top half, after it
 * over its bottom half. Null when it cannot land there (a mission's member, a row of another
 * group) or would not move.
 */
export function dropPlace(
  listing: FlightListing,
  dragged: string,
  over: string,
  after: boolean,
): DropPlace | null {
  const among = siblings(listing, dragged);
  if (!among?.includes(over)) return null;
  const moved = moveId(among, dragged, over, after);
  return moved.every((id, i) => id === among[i]) ? null : { target: over, after };
}

/** Where Alt+Up (-1) or Alt+Down (1) moves a flight: past the row beside it. Null at an end. */
export function stepPlace(listing: FlightListing, flightId: string, by: -1 | 1): DropPlace | null {
  const among = siblings(listing, flightId);
  const target = among?.[among.indexOf(flightId) + by];
  return target === undefined ? null : { target, after: by > 0 };
}

/**
 * The order to save after a move: every flight in no constellation, in the order they now have,
 * so flights that are gone drop out of it. At most MAX_FLIGHT_ORDER ids.
 */
export function movedOrder(
  flights: readonly FlightInfo[],
  order: readonly string[] | undefined,
  flightId: string,
  place: DropPlace,
): string[] {
  const now = orderFlights(
    flights.filter((f) => !f.constellation),
    order,
  ).map((f) => f.id);
  return moveId(now, flightId, place.target, place.after).slice(0, MAX_FLIGHT_ORDER);
}

/**
 * The order once a flight resumed or started again as a new flight: the new id takes the old
 * one's place, so it keeps the place it was dragged to. Null when the old id is not in the order.
 */
export function replacedInOrder(
  order: readonly string[] | undefined,
  oldId: string,
  newId: string,
): string[] | null {
  if (!order?.includes(oldId)) return null;
  return order.map((id) => (id === oldId ? newId : id));
}

/**
 * Every flight in the order the list shows them sorted by start (arrangeFlights): constellations'
 * flights first, then the rest in the order they were dragged into. For the collapsed rail.
 */
export function listOrder(
  flights: readonly FlightInfo[],
  order: readonly string[] | undefined,
): FlightInfo[] {
  return [
    ...flights.filter((f) => f.constellation),
    ...orderFlights(
      flights.filter((f) => !f.constellation),
      order,
    ),
  ];
}
