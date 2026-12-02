// Constellations on the board (docs/SPEC.md, Constellation): members grouped under their
// constellation, kept pure so it can be tested.
import {
  type BoardNote,
  branchSlug,
  type ConstellationRef,
  type FlightInfo,
  type MergePreview,
  type MergeResult,
  type MissionInfo,
  type MissionLogEntry,
  mergeable,
  type Overlap,
} from '@fd/shared';

export interface FlightGroup {
  /** The constellation, or null for the flights that belong to none. */
  constellation: ConstellationRef | null;
  /** The base branch the members were cut from, when known. */
  base: string | null;
  flights: FlightInfo[];
}

/**
 * Flights as groups: each constellation with its members, in the order its first member appears,
 * then the flights in no constellation. Member order is kept.
 */
export function groupByConstellation(flights: readonly FlightInfo[]): FlightGroup[] {
  const groups = new Map<string, FlightGroup>();
  const loose: FlightInfo[] = [];
  for (const f of flights) {
    const c = f.constellation;
    if (!c) {
      loose.push(f);
      continue;
    }
    const group = groups.get(c.id);
    if (group) {
      group.flights.push(f);
      group.base ??= f.worktree?.base ?? null;
    } else {
      groups.set(c.id, { constellation: c, base: f.worktree?.base ?? null, flights: [f] });
    }
  }
  return [
    ...groups.values(),
    ...(loose.length > 0 ? [{ constellation: null, base: null, flights: loose }] : []),
  ];
}

/**
 * What a member's row says about its overlaps: the first file and who else edited it, with a
 * count of the rest, and every file in the title. Null when there are none.
 */
export function overlapNote(
  overlaps: readonly Overlap[] | undefined,
  nameOf: (flightId: string) => string,
): { text: string; title: string } | null {
  const first = overlaps?.[0];
  if (!overlaps || !first) return null;
  const line = (o: Overlap) => `${o.file} (also ${o.with.map(nameOf).join(', ')})`;
  const more = overlaps.length - 1;
  return {
    text: `Also edited by ${first.with.map(nameOf).join(', ')}: ${first.file}${more > 0 ? ` +${more} more` : ''}`,
    title: `Files another member also edited:\n${overlaps.map(line).join('\n')}`,
  };
}

/**
 * A member's overlaps without the files it is already shown to conflict on, so one file is not
 * warned about twice (the conflict says more).
 */
export function overlapsBesideConflicts(
  overlaps: readonly Overlap[] | undefined,
  flight: FlightInfo,
): Overlap[] {
  const key = (f: string) => f.replace(/\\/g, '/').toLowerCase();
  const conflicted = new Set((flight.conflicts ?? []).flatMap((c) => c.files.map(key)));
  return (overlaps ?? []).filter((o) => !conflicted.has(key(o.file)));
}

/** How many files in a constellation more than one member edited. */
export function overlapCount(
  members: readonly FlightInfo[],
  overlaps: ReadonlyMap<string, readonly Overlap[]>,
): number {
  const files = new Set<string>();
  for (const m of members) {
    for (const o of overlaps.get(m.id) ?? []) files.add(o.file.replace(/\\/g, '/').toLowerCase());
  }
  return files.size;
}

/**
 * What a member's row says about predicted merge conflicts (docs/SPEC.md, Constellation, step 3):
 * the first branch it would conflict with and how many files, with every file in the title.
 */
export function conflictNote(
  flight: FlightInfo,
  nameOf: (flightId: string) => string,
): { text: string; title: string } | null {
  // Once merged, resolving a conflict is the other member's job: its own row says so.
  const conflicts = flight.merged ? [] : (flight.conflicts ?? []);
  const first = conflicts[0];
  if (!first) return null;
  const base = flight.worktree?.base ?? 'the base';
  const who = (withId: string | null) => (withId === null ? base : nameOf(withId));
  const files = (n: number) => `${n} file${n === 1 ? '' : 's'}`;
  const more = conflicts.length - 1;
  return {
    text: `Would conflict with ${who(first.with)}: ${first.files.length === 1 ? first.files[0] : files(first.files.length)}${more > 0 ? ` +${more} more` : ''}`,
    title: `Committed work that would conflict if merged today:\n${conflicts
      .map((c) => `${who(c.with)}: ${c.files.join(', ')}`)
      .join('\n')}`,
  };
}

/**
 * The id a launch of constellation `name` should use: the one already running under that name
 * (any case or spacing that makes the same branches), so launching it again, or launching its
 * failed members again, adds to it instead of starting a second one on the same branches.
 */
export function constellationIdFor(
  name: string,
  flights: readonly FlightInfo[],
  newId: () => string,
): string {
  const slug = branchSlug(name, 'group');
  const live = flights.find(
    (f) => f.constellation && branchSlug(f.constellation.name, 'group') === slug,
  );
  return live?.constellation?.id ?? newId();
}

/**
 * Whether a member's row offers Merge...: it has its worktree, is finished, and has work not
 * already in the landing branch.
 */
export function canMerge(flight: FlightInfo): boolean {
  return Boolean(
    flight.constellation &&
      flight.role !== 'director' &&
      flight.worktree &&
      !flight.worktreeRemoved &&
      !flight.merged &&
      mergeable(flight.status),
  );
}

/** A note's line on the board: who, when (local time), and what. */
export function noteLine(note: BoardNote): { who: string; when: string; text: string } {
  const when = new Date(note.at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  return { who: note.name, when, text: note.text };
}

/** A mission's phase, as its heading says it (docs/SPEC.md, Flight Director). */
export function missionPhaseText(m: Pick<MissionInfo, 'phase' | 'base' | 'started'>): string {
  switch (m.phase) {
    case 'planning':
      return 'The Director is planning';
    case 'approval':
      return 'A plan is ready for you';
    case 'working':
      return m.started.length ? 'The crew is working' : 'Starting the crew';
    case 'integrating':
      return 'The Director is merging and testing';
    case 'landed':
      return `Landed on ${m.base}`;
    case 'stopped':
      return 'Stopped';
  }
}

/** One crew member in the mission view: the plan's member, its flight if started, and its state. */
export interface CrewRow {
  name: string;
  task: string;
  owns: string[];
  flight: FlightInfo | null;
  /** In words: not started, or the flight's status. */
  state: string;
}

/** The mission view's crew: every plan member, with the newest flight started for it. */
export function crewRows(mission: MissionInfo, flights: readonly FlightInfo[]): CrewRow[] {
  const sameName = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase();
  return (mission.plan?.members ?? []).map((m) => {
    const ids = mission.started.filter((s) => sameName(s.name, m.name)).map((s) => s.flightId);
    const flight = [...flights].reverse().find((f) => ids.includes(f.id)) ?? null;
    const state = !flight
      ? 'not started'
      : flight.exit
        ? flight.stopped
          ? 'stopped'
          : 'ended'
        : flight.status === 'needs-you'
          ? 'needs you'
          : flight.status;
    return {
      name: m.name,
      task: m.task,
      owns: mission.owners.filter((o) => sameName(o.member, m.name)).map((o) => o.path),
      flight,
      state,
    };
  });
}

/** What each kind of mission log line is called in the mission view. */
export function logLabel(kind: MissionLogEntry['kind']): string {
  return {
    mission: 'Mission',
    plan: 'Plan',
    member: 'Crew',
    ownership: 'Files',
    refused: 'Refused',
    permission: 'Permission',
    git: 'Branch',
    director: 'Director',
    landing: 'Landing',
  }[kind];
}

/** The question that approves one merge into the landing branch (docs/SPEC.md, step 5). */
export function mergeQuestion(memberName: string, branch: string, p: MergePreview): string {
  const commits = `${p.commits} commit${p.commits === 1 ? '' : 's'}`;
  const where = p.landingExists ? p.landing : `${p.landing} (created from the base)`;
  return [
    `Merge ${memberName} (${branch}, ${commits}) into ${where}?`,
    '',
    'Only that branch moves. Your checkout, the base branch, and every working folder stay as they are, and nothing is pushed.',
  ].join('\n');
}

/** What the board says after a merge was asked for. */
export function mergeOutcome(memberName: string, r: MergeResult): string {
  if (r.merged) {
    return `Merged ${memberName} into ${r.landing}. Merge ${r.landing} into your base branch when you are ready.`;
  }
  return r.conflicts.length > 0
    ? `${r.reason}\n\nConflicting files:\n${r.conflicts.join('\n')}`
    : r.reason;
}
