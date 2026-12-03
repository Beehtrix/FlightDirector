// The sidebar's flight list (docs/SPEC.md, Layouts): its sort, its filters, and its Ended group,
// kept pure so it can be tested.

import type { FlightInfo, FlightSort } from '@fd/shared';
import { type FlightGroup, groupByConstellation } from './constellation';
import { urgency } from './fuzzy';
import { flightLabel } from './layout';

/** What the list counts and filters a flight as: its status while it runs, or ended. */
export type FlightBucket = 'needs-you' | 'done' | 'working' | 'idle' | 'starting' | 'ended';

/** The buckets in the order their chips show, which is also the order of the status sort. */
export const BUCKETS: readonly FlightBucket[] = [
  'needs-you',
  'done',
  'working',
  'idle',
  'starting',
  'ended',
];

export function flightBucket(f: Pick<FlightInfo, 'status' | 'exit'>): FlightBucket {
  if (f.exit || f.status === 'exited' || f.status === 'error') return 'ended';
  return f.status;
}

/** Where a bucket comes in the status sort: the list view's order (fuzzy.ts), with ended last. */
const bucketRank = (b: FlightBucket): number => (b === 'ended' ? 4 : urgency(b));

export interface StatusChip {
  bucket: FlightBucket;
  count: number;
  /** "2 need you", "3 working". */
  label: string;
}

/**
 * The chips in the list's heading: one per bucket that has flights, and the bucket the list is
 * filtered to even once it has none, so the filter can always be seen and cleared.
 */
export function statusChips(
  flights: readonly FlightInfo[],
  active: FlightBucket | null,
): StatusChip[] {
  const counts = new Map<FlightBucket, number>();
  for (const f of flights) counts.set(flightBucket(f), (counts.get(flightBucket(f)) ?? 0) + 1);
  return BUCKETS.filter((b) => counts.has(b) || b === active).map((bucket) => {
    const count = counts.get(bucket) ?? 0;
    const what = bucket === 'needs-you' ? (count === 1 ? 'needs you' : 'need you') : bucket;
    return { bucket, count, label: `${count} ${what}` };
  });
}

/**
 * Whether a flight matches what is typed in the filter box: every word is somewhere in its name,
 * its folder, or its worktree's branch, ignoring case. An empty filter matches every flight.
 */
export function matchesFilter(flight: FlightInfo, query: string): boolean {
  const text = [flightLabel(flight), flight.cwd, flight.worktree?.branch ?? '']
    .join('\n')
    .toLowerCase();
  return query
    .toLowerCase()
    .split(/\s+/)
    .every((word) => text.includes(word));
}

/** How the list is shown: its sort and its two filters. */
export interface ListChoice {
  sort: FlightSort;
  /** The filter box's text. */
  query: string;
  /** The bucket a status chip filters to, or null. */
  status: FlightBucket | null;
}

export const isFiltered = (choice: Pick<ListChoice, 'query' | 'status'>): boolean =>
  choice.status !== null || choice.query.trim() !== '';

/** One entry of the list: a flight in no constellation, or a constellation with its members. */
export type ListEntry =
  | { flight: FlightInfo; group?: undefined }
  | {
      /** The whole constellation, for its heading. */
      group: FlightGroup & { constellation: NonNullable<FlightGroup['constellation']> };
      /** Its members that show: those that match the filters, in the list's order. */
      shown: FlightInfo[];
    };

export interface FlightListing {
  entries: ListEntry[];
  /** The Ended group: ended flights that are in no constellation. */
  ended: FlightInfo[];
}

/**
 * The list as it shows. A constellation's members stay together under its heading, ended ones
 * too; the other ended flights gather in the Ended group. Sorted by start, constellations come
 * first as they always have. Sorted by status, a constellation moves as one block, placed by its
 * most urgent member, and its members are sorted the same way; ties keep the start order. A filter
 * keeps the flights that match, and a constellation only while one of its members does.
 *
 * `held` gives the bucket to place a flight by in place of its own (see holdBuckets).
 */
export function arrangeFlights(
  flights: readonly FlightInfo[],
  choice: ListChoice,
  held?: ReadonlyMap<string, FlightBucket>,
): FlightListing {
  const bucketOf = (f: FlightInfo) => held?.get(f.id) ?? flightBucket(f);
  const rank = (f: FlightInfo) => bucketRank(bucketOf(f));
  const byStatus = choice.sort === 'status';
  const matches = (f: FlightInfo) =>
    (choice.status === null || bucketOf(f) === choice.status) && matchesFilter(f, choice.query);

  const placed: { entry: ListEntry; rank: number }[] = [];
  const ended: FlightInfo[] = [];
  for (const group of groupByConstellation(flights)) {
    const shown = group.flights.filter(matches);
    if (group.constellation) {
      if (shown.length === 0) continue;
      if (byStatus) shown.sort((a, b) => rank(a) - rank(b));
      placed.push({
        entry: { group: { ...group, constellation: group.constellation }, shown },
        rank: Math.min(...shown.map(rank)),
      });
      continue;
    }
    for (const flight of shown) {
      if (bucketOf(flight) === 'ended') ended.push(flight);
      else placed.push({ entry: { flight }, rank: rank(flight) });
    }
  }
  if (byStatus) placed.sort((a, b) => a.rank - b.rank);
  return { entries: placed.map((p) => p.entry), ended };
}

/**
 * The buckets the list places its flights by. While `hold` (the pointer is over the list), a
 * flight keeps the bucket it had, so a change of status moves no row under the pointer: the row
 * shows its new status where it is, and moves once the pointer has left. New flights get their
 * own bucket, and flights that are gone are dropped.
 */
export function holdBuckets(
  prev: ReadonlyMap<string, FlightBucket> | null,
  flights: readonly FlightInfo[],
  hold: boolean,
): Map<string, FlightBucket> {
  return new Map(
    flights.map((f) => [f.id, (hold ? prev?.get(f.id) : undefined) ?? flightBucket(f)]),
  );
}
