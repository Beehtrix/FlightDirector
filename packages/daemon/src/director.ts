// The Flight Director's tools (docs/SPEC.md, Flight Director, step 2): proposing a plan, starting
// and steering members, ownership, the log, and the notes FlightDirector types into the Director
// when something happens to its crew. Everything is about the asking Director's own mission.
import {
  branchSlug,
  constellationOverlaps,
  type FlightInfo,
  type HookPayload,
  landingBranch,
  MissionPlan,
  type MissionPlan as MissionPlanType,
  memberBranch,
  memberBrief,
  OwnedPath,
  ownedKey,
  planOwners,
  planProblem,
} from '@fd/shared';
import { type CreateOptions, type FlightRegistry, PROMPTABLE } from './flights.js';
import type { RunGit } from './git.js';
import type { LandingService } from './landing.js';
import type { SettingsStore } from './layouts.js';
import { MAX_OWNERS, type MissionRecord, type MissionService, missionFlights } from './missions.js';
import { samePath } from './path-list.js';
import type { WorktreeService } from './worktrees.js';

/** What a tool call answers: text for the model, and whether it is an error. */
export interface ToolResult {
  text: string;
  isError?: boolean;
}

const error = (text: string): ToolResult => ({ text, isError: true });
const ok = (value: unknown): ToolResult => ({
  text: typeof value === 'string' ? value : JSON.stringify(value),
});

/** The Director-only tools, as MCP lists them. */
export const DIRECTOR_TOOLS = [
  {
    name: 'propose_plan',
    description:
      'Propose the crew: a short summary and the members, each with a name, a task, and the repo-relative files, folders, or globs it owns (owns). The user approves it in the app; start_member works only after that. A new proposal replaces the last.',
    inputSchema: {
      type: 'object',
      properties: {
        summary: { type: 'string' },
        members: {
          type: 'array',
          items: {
            type: 'object',
            properties: {
              name: { type: 'string' },
              task: { type: 'string' },
              owns: { type: 'array', items: { type: 'string' } },
            },
            required: ['name', 'task'],
          },
        },
      },
      required: ['members'],
    },
  },
  {
    name: 'start_member',
    description:
      'Start a member of the approved plan, by name, in its own worktree on its own branch cut from your branch as it is now.',
    inputSchema: {
      type: 'object',
      properties: { name: { type: 'string' } },
      required: ['name'],
    },
  },
  {
    name: 'send_member',
    description:
      'Send a running member a follow-up prompt. Only reaches a member that is idle or done; otherwise it says what the member is doing.',
    inputSchema: {
      type: 'object',
      properties: { name: { type: 'string' }, text: { type: 'string' } },
      required: ['name', 'text'],
    },
  },
  {
    name: 'crew_status',
    description:
      "The whole crew: each plan member's task, files owned, status, branch, commits not yet in your branch, uncommitted files, files edited, overlaps, predicted conflicts, and its last message.",
    inputSchema: { type: 'object', properties: {}, additionalProperties: false },
  },
  {
    name: 'set_owner',
    description:
      'Give a repo-relative file, folder, or glob to a member of the plan, or to nobody (member omitted).',
    inputSchema: {
      type: 'object',
      properties: { path: { type: 'string' }, member: { type: 'string' } },
      required: ['path'],
    },
  },
  {
    name: 'stop_member',
    description: 'Stop a running member. Its branch and worktree stay.',
    inputSchema: {
      type: 'object',
      properties: { name: { type: 'string' } },
      required: ['name'],
    },
  },
  {
    name: 'land',
    description:
      'When every member is merged into your branch and the tests pass: move the base branch forward to your branch (fast-forward only, nothing pushed), then FlightDirector stops the crew and you and removes the mission worktrees and branches. Refused with what to do first if anything is not ready.',
    inputSchema: {
      type: 'object',
      properties: { summary: { type: 'string' } },
      required: ['summary'],
    },
  },
  {
    name: 'log',
    description:
      'Add a line to the mission log the user sees: decisions, merges, conflicts and how they were resolved, test results.',
    inputSchema: {
      type: 'object',
      properties: { text: { type: 'string' } },
      required: ['text'],
    },
  },
] as const;

/** What the Director's tools use. */
export interface DirectorServices {
  registry: FlightRegistry;
  missions: MissionService;
  worktrees: WorktreeService;
  settings: SettingsStore;
  /** Read-only git, for crew_status. */
  runGit: RunGit;
  /** Starts a flight as the API does. */
  create: (cwd: string, options: CreateOptions) => Promise<FlightInfo>;
  /** Landing and cleanup (step 6). */
  landing: LandingService;
}

const live = (f: FlightInfo) => f.exit === null;
const sameName = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase();
const flightName = (f: FlightInfo) => f.name ?? f.id;

/** Notes kept for a Director that cannot take them yet. */
export const MAX_QUEUED_NOTES = 50;

/**
 * Notes FlightDirector types into a mission's Director, queued until it is idle or done (its
 * first prompt typed), then sent together as one prompt.
 */
export class DirectorInbox {
  readonly #registry: FlightRegistry;
  readonly #missions: MissionService;
  readonly #queued = new Map<string, string[]>();
  readonly #retryMs: number;
  #retry: ReturnType<typeof setTimeout> | undefined;

  constructor(registry: FlightRegistry, missions: MissionService, retryMs = 1000) {
    this.#retryMs = retryMs;
    this.#registry = registry;
    this.#missions = missions;
    registry.onChange(() => this.flush());
  }

  /** Queue a note for a mission's Director and send it as soon as the Director can take it. */
  tell(missionId: string, text: string): void {
    // A Director that is not running takes none, so only the newest are kept.
    const notes = [...(this.#queued.get(missionId) ?? []), text].slice(-MAX_QUEUED_NOTES);
    this.#queued.set(missionId, notes);
    this.flush();
  }

  /** Notes waiting for a mission's Director (for tests and the mission view). */
  queued(missionId: string): string[] {
    return [...(this.#queued.get(missionId) ?? [])];
  }

  flush(): void {
    if (this.#queued.size === 0) return;
    const flights = this.#registry.list();
    for (const [missionId, notes] of this.#queued) {
      if (!this.#missions.get(missionId)) {
        this.#queued.delete(missionId);
        continue;
      }
      const { director } = missionFlights(missionId, flights);
      if (!director || !live(director) || director.promptPending) continue;
      if (!PROMPTABLE.includes(director.status)) continue;
      const text = notes.map((n) => `[FlightDirector] ${n}`).join('\n');
      const { sent } = this.#registry.promptFlights([director.id], text);
      if (sent.length > 0) {
        this.#queued.delete(missionId);
      } else if (this.#retry === undefined) {
        // Refused although idle or done: a prompt was typed a moment ago and Claude has not
        // taken it yet. No change in the flight list may follow, so try again shortly.
        this.#retry = setTimeout(() => {
          this.#retry = undefined;
          this.flush();
        }, this.#retryMs);
      }
    }
  }

  /** Stop retrying (daemon shutdown, tests). */
  dispose(): void {
    clearTimeout(this.#retry);
    this.#retry = undefined;
  }
}

/** The mission the asking Director leads, or an error saying why there is none. */
function missionOf(s: DirectorServices, me: FlightInfo): MissionRecord | ToolResult {
  if (me.role !== 'director' || !me.constellation) {
    return error("Only a mission's Flight Director can use this tool.");
  }
  const mission = s.missions.get(me.constellation.id);
  return mission ?? error('This mission is not known to FlightDirector any more.');
}

const isResult = (v: unknown): v is ToolResult =>
  typeof v === 'object' && v !== null && 'text' in v;

/** A plan member's running flight, if it has one. */
function memberFlight(mission: MissionRecord, flights: readonly FlightInfo[], name: string) {
  const { members } = missionFlights(mission.id, flights);
  return members.filter((m) => sameName(flightName(m), name)).find(live) ?? null;
}

/** Members being started, by mission: their flights do not exist yet. */
const starting = new Map<string, Set<string>>();

/** start_member, once its checks have passed: the member's worktree, then its flight. */
async function startMember(
  s: DirectorServices,
  mission: MissionRecord,
  member: MissionPlanType['members'][number],
): Promise<ToolResult> {
  const { worktreeRoot } = await s.settings.get();
  let made: Awaited<ReturnType<WorktreeService['ensure']>>;
  try {
    made = await s.worktrees.ensure(
      mission.repo,
      `${branchSlug(mission.name, 'group')}-${branchSlug(member.name, 'member')}`,
      { branch: memberBranch(mission.name, member.name), base: landingBranch(mission.name) },
      worktreeRoot,
    );
  } catch (err) {
    return error(
      `Could not make ${member.name}'s worktree: ${err instanceof Error ? err.message : String(err)}`,
    );
  }
  // Branched from the Director's branch, which is also what its conflicts and branch changes
  // are measured against (the worktree's base).
  const worktree = made.worktree;
  try {
    await s.create(made.cwd, {
      name: member.name,
      args: mission.args,
      worktree,
      constellation: { id: mission.id, name: mission.name },
      task: member.task,
      prompt: memberBrief(mission, member),
    });
  } catch (err) {
    if (made.created) {
      await s.worktrees
        .remove(made.worktree, false)
        .catch((e: unknown) => console.error('daemon: could not remove worktree:', e));
    }
    return error(
      `Could not start ${member.name}: ${err instanceof Error ? err.message : String(err)}`,
    );
  }
  await s.missions.log(mission.id, {
    kind: 'member',
    member: member.name,
    text: `Started on ${worktree.branch}.`,
  });
  return ok(
    `${member.name} started on ${worktree.branch}. FlightDirector will tell you here when it finishes a turn.`,
  );
}

/** Runs one Director tool. Unknown tools and wrong arguments are errors the model can read. */
export async function callDirectorTool(
  s: DirectorServices,
  me: FlightInfo,
  tool: string,
  args: Record<string, unknown>,
): Promise<ToolResult> {
  const found = missionOf(s, me);
  if (isResult(found)) return found;
  const mission = found;
  const flights = s.registry.list();
  const str = (key: string) => (typeof args[key] === 'string' ? (args[key] as string).trim() : '');

  switch (tool) {
    case 'propose_plan': {
      const parsed = MissionPlan.safeParse({ summary: args.summary ?? '', members: args.members });
      if (!parsed.success) {
        return error(`That plan is not valid: ${parsed.error.issues[0]?.message ?? 'check it'}.`);
      }
      if (parsed.data.members.length > mission.cap) {
        return error(
          `The plan has ${parsed.data.members.length} members; this mission allows at most ${mission.cap}.`,
        );
      }
      const problem = planProblem(parsed.data);
      if (problem) return error(`That plan is not valid: ${problem}`);
      await s.missions.update(mission.id, (r) => ({
        ...r,
        plan: parsed.data,
        approved: false,
        owners: planOwners(parsed.data),
      }));
      await s.missions.log(mission.id, {
        kind: 'plan',
        text: `Plan proposed: ${parsed.data.members.map((m) => m.name).join(', ')}${parsed.data.summary ? `. ${parsed.data.summary}` : ''}`,
      });
      return ok(
        'The plan is shown to the user. Tell them about it briefly and wait: FlightDirector tells you here when they approve it or ask for changes, and start_member works only after approval.',
      );
    }

    case 'start_member': {
      const name = str('name');
      // A landed mission is over: its crew is stopped and its worktrees and branches removed.
      if (mission.landedAt !== null) return error('This mission has already landed.');
      if (!mission.plan || !mission.approved) {
        return error('The plan is not approved yet. Wait for the user to approve it in the app.');
      }
      const member = mission.plan.members.find((m) => sameName(m.name, name));
      if (!member) {
        return error(
          `${name || 'That member'} is not in the approved plan (${mission.plan.members.map((m) => m.name).join(', ')}).`,
        );
      }
      // Members being started count too: a model often sends several start_member calls at once,
      // and each waits on git before its flight exists.
      const key = member.name.toLowerCase();
      const pending = starting.get(mission.id) ?? new Set<string>();
      if (memberFlight(mission, flights, member.name) || pending.has(key)) {
        return error(`${member.name} is already running.`);
      }
      const running =
        missionFlights(mission.id, flights).members.filter(live).length + pending.size;
      if (running >= mission.cap) {
        return error(
          `${running} members are running, the most this mission allows. Stop one first.`,
        );
      }
      starting.set(mission.id, pending.add(key));
      try {
        return await startMember(s, mission, member);
      } finally {
        pending.delete(key);
        if (pending.size === 0) starting.delete(mission.id);
      }
    }

    case 'send_member': {
      const name = str('name');
      const text = str('text');
      if (!text) return error('send_member needs text.');
      const f = memberFlight(mission, flights, name);
      if (!f) return error(`${name || 'That member'} is not running.`);
      const { sent, skipped } = s.registry.promptFlights([f.id], text);
      if (sent.length === 0) {
        return error(
          `${flightName(f)} is ${skipped[0]?.status ?? 'busy'}, so the prompt was not sent. Try again once it is idle or done.`,
        );
      }
      await s.missions.log(mission.id, {
        kind: 'director',
        member: flightName(f),
        text: `Sent: ${text}`,
      });
      return ok(`Sent to ${flightName(f)}.`);
    }

    case 'crew_status':
      return ok(await crewStatus(s, mission, flights));

    case 'set_owner': {
      const parsed = OwnedPath.safeParse(str('path'));
      if (!parsed.success) return error('path must be repo-relative, without .. or a drive.');
      const to = str('member');
      if (to && !mission.plan?.members.some((m) => sameName(m.name, to))) {
        return error(`${to} is not in the plan.`);
      }
      const member = to ? mission.plan?.members.find((m) => sameName(m.name, to))?.name : undefined;
      const key = ownedKey(parsed.data);
      // Answered here: the record would refuse one more, and a thrown error is no tool answer.
      const others = mission.owners.filter((o) => ownedKey(o.path) !== key).length;
      if (member && others >= MAX_OWNERS) {
        return error(
          `This mission already keeps ${MAX_OWNERS} owned paths, the most it can. Give a folder or a glob instead of single files.`,
        );
      }
      await s.missions.update(mission.id, (r) => ({
        ...r,
        owners: [
          ...r.owners.filter((o) => ownedKey(o.path) !== key),
          ...(member ? [{ path: parsed.data, member }] : []),
        ],
      }));
      const text = member
        ? `${parsed.data} now belongs to ${member}.`
        : `${parsed.data} now belongs to nobody.`;
      await s.missions.log(mission.id, { kind: 'ownership', text });
      return ok(text);
    }

    case 'stop_member': {
      const name = str('name');
      const f = memberFlight(mission, flights, name);
      if (!f) return error(`${name || 'That member'} is not running.`);
      s.registry.stop(f.id);
      await s.missions.log(mission.id, {
        kind: 'member',
        member: flightName(f),
        text: 'Stopped by the Director.',
      });
      return ok(`${flightName(f)} stopped. Its branch and worktree stay.`);
    }

    case 'land': {
      const summary = str('summary');
      if (mission.landedAt !== null) return error('This mission has already landed.');
      // The base moves only for a mission the user approved: never for work no plan covered,
      // and never while a plan they have not read yet waits on its card.
      if (!mission.plan || !mission.approved) {
        const reason = mission.plan
          ? 'The plan is waiting for the user to approve it in the app. Land once they have.'
          : 'The user has not approved a plan for this mission, so nothing can land. Propose one with propose_plan and wait for them to approve it in the app.';
        await s.missions.log(mission.id, { kind: 'landing', text: `Not landed yet: ${reason}` });
        return error(reason);
      }
      let landed: Awaited<ReturnType<LandingService['land']>>;
      try {
        landed = await s.landing.land(mission, flights);
      } catch (err) {
        return error(`Could not land: ${err instanceof Error ? err.message : String(err)}`);
      }
      if (!landed.landed) {
        await s.missions.log(mission.id, {
          kind: 'landing',
          text: `Not landed yet: ${landed.reason}`,
        });
        return error(landed.reason);
      }
      await s.missions.update(mission.id, (r) => ({ ...r, landedAt: Date.now() }));
      const commits = `${landed.commits} commit${landed.commits === 1 ? '' : 's'}`;
      await s.missions.log(mission.id, {
        kind: 'landing',
        text: `Landed ${commits} on ${landed.base}${summary ? `: ${summary}` : '.'}`,
      });
      return ok(
        `Landed ${commits} on ${landed.base}. Tell the user it is done, in a few lines. When you finish this turn, FlightDirector stops the crew and you and removes the mission's worktrees and branches.`,
      );
    }

    case 'log': {
      const text = str('text');
      if (!text) return error('log needs text.');
      await s.missions.log(mission.id, { kind: 'director', text });
      return ok('Logged.');
    }

    default:
      return error(`Unknown tool: ${tool}`);
  }
}

/** crew_status: every plan member, running or not, with what git and the hooks know about it. */
async function crewStatus(
  s: DirectorServices,
  mission: MissionRecord,
  flights: readonly FlightInfo[],
) {
  const { members } = missionFlights(mission.id, flights);
  const overlaps = constellationOverlaps(flights);
  const landing = landingBranch(mission.name);
  const nameOf = (id: string | null) =>
    id === null ? landing : flightName(flights.find((f) => f.id === id) ?? ({ id } as FlightInfo));
  const count = async (cwd: string, args: string[], lines: boolean) => {
    try {
      const out = (await s.runGit(cwd, args)).trim();
      return lines ? out.split('\n').filter(Boolean).length : Number(out) || 0;
    } catch {
      return null;
    }
  };
  const plan: MissionPlanType['members'] = mission.plan?.members ?? [];
  const rows = await Promise.all(
    plan.map(async (m) => {
      const f = members.filter((x) => sameName(flightName(x), m.name)).at(-1);
      const branch = memberBranch(mission.name, m.name);
      return {
        name: m.name,
        task: m.task,
        owns: mission.owners.filter((o) => sameName(o.member, m.name)).map((o) => o.path),
        status: f ? (f.exit ? (f.stopped ? 'stopped' : 'exited') : f.status) : 'not started',
        branch,
        commitsNotInYourBranch: await count(
          mission.repo,
          ['rev-list', '--count', `${landing}..${branch}`],
          false,
        ),
        uncommittedFiles:
          f?.worktree && !f.worktreeRemoved
            ? await count(f.worktree.path, ['status', '--porcelain'], true)
            : null,
        filesEdited: f?.touched ?? [],
        alsoEditedByOthers: f
          ? (overlaps.get(f.id) ?? []).map((o) => ({ file: o.file, by: o.with.map(nameOf) }))
          : [],
        wouldConflictIfMerged: f
          ? (f.conflicts ?? []).map((c) => ({ with: nameOf(c.with), files: c.files }))
          : [],
        lastMessage: f?.summary ?? null,
      };
    }),
  );
  return {
    mission: mission.name,
    goal: mission.goal,
    yourBranch: landing,
    base: mission.base,
    planApproved: mission.approved,
    members: rows,
  };
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/**
 * After a mission lands (step 6): stop its flights, remove their worktrees (any with uncommitted
 * changes is kept), and delete its branches that are merged, then log what was done and kept.
 */
export async function cleanupMission(s: DirectorServices, missionId: string): Promise<void> {
  const mission = s.missions.get(missionId);
  if (!mission) return;
  const mine = () => s.registry.list().filter((f) => f.constellation?.id === missionId);
  for (const f of mine()) if (live(f)) s.registry.stop(f.id);
  for (let i = 0; i < 50 && mine().some(live); i++) await sleep(200);
  // Every member the plan names or that ever started. Git says which worktrees are theirs: a
  // member's row may have been closed, and after a restart no flight is on the board at all.
  const members = [
    ...new Set([
      ...(mission.plan?.members.map((m) => m.name) ?? []),
      ...missionFlights(missionId, mine()).members.map(flightName),
    ]),
  ];
  const branches = new Set([
    landingBranch(mission.name),
    ...members.map((n) => memberBranch(mission.name, n)),
  ]);
  const removed: string[] = [];
  const kept: string[] = [];
  const worktrees = await s.worktrees.onBranches(mission.repo, branches).catch((err: unknown) => {
    kept.push(`the worktrees (${err instanceof Error ? err.message : String(err)})`);
    return [];
  });
  for (const w of worktrees) {
    const flights = mine().filter((f) => f.worktree && samePath(f.worktree.path, w.path));
    const name = flights[0] ? flightName(flights[0]) : w.branch;
    if (flights.some(live)) {
      kept.push(`${name}'s worktree (its flight is still running)`);
      continue;
    }
    try {
      const changes = await s.worktrees.changes(w);
      if (changes > 0) {
        kept.push(`${name}'s worktree (${changes} uncommitted file${changes === 1 ? '' : 's'})`);
        continue;
      }
      await s.worktrees.remove({ repo: mission.repo, path: w.path }, false);
      for (const f of flights) s.registry.clearWorktree(f.id);
      removed.push(name);
    } catch (err) {
      kept.push(`${name}'s worktree (${err instanceof Error ? err.message : String(err)})`);
    }
  }
  const deleted = await s.landing.deleteBranches(mission, members).catch((err: unknown) => ({
    deleted: [] as string[],
    kept: [`the branches (${err instanceof Error ? err.message : String(err)})`],
  }));
  kept.push(...deleted.kept);
  await s.missions
    .update(missionId, (r) => ({ ...r, cleanedAt: Date.now() }))
    .catch((err: unknown) => console.error('daemon: could not save a mission:', err));
  await s.missions.log(missionId, {
    kind: 'landing',
    text: `Cleaned up: removed ${removed.length} worktree${removed.length === 1 ? '' : 's'} and deleted ${deleted.deleted.length} branch${deleted.deleted.length === 1 ? '' : 'es'}.${kept.length ? ` Kept: ${kept.join('; ')}.` : ''}`,
  });
}

/**
 * Cleans up a landed mission once its Director finishes the turn in which it landed (so it can
 * tell the user first), or after `fallbackMs` if that turn never ends. A mission that landed but
 * was not cleaned up before the daemon stopped is cleaned up now.
 */
export function wireMissionCleanup(s: DirectorServices, fallbackMs = 120_000): void {
  const started = new Set<string>();
  const run = (missionId: string) => {
    if (started.has(missionId)) return;
    started.add(missionId);
    cleanupMission(s, missionId).catch((err: unknown) =>
      console.error('daemon: mission cleanup failed:', err),
    );
  };
  s.registry.onHook((flightId, payload) => {
    if (payload.hook_event_name !== 'Stop') return;
    const f = s.registry.list().find((x) => x.id === flightId);
    const missionId = f?.role === 'director' ? f.constellation?.id : undefined;
    if (missionId && s.missions.get(missionId)?.landedAt != null) run(missionId);
  });
  s.missions.onLog((missionId, entry) => {
    if (entry.kind === 'landing' && entry.text.startsWith('Landed ')) {
      // Never keeps the daemon from quitting; what is left is cleaned up at the next start.
      setTimeout(() => run(missionId), fallbackMs).unref();
    }
  });
  for (const m of s.missions.list()) {
    if (m.landedAt !== null && m.cleanedAt === undefined) run(m.id);
  }
}

/**
 * Tells a mission's Director what happens to its crew: a member finishing a turn (with the start
 * of its last message), or ending (exited, stopped, or crashed).
 */
export function wireDirectorNotes(
  registry: FlightRegistry,
  missions: MissionService,
  inbox: DirectorInbox,
): void {
  const ended = new Set<string>();
  registry.onChange(() => {
    for (const f of registry.list()) {
      const missionId = f.constellation?.id;
      if (!f.exit || ended.has(f.id) || f.role === 'director' || !missionId) continue;
      ended.add(f.id);
      // A landed mission's crew is stopped by its cleanup, which logs that itself.
      if (!missions.get(missionId) || missions.get(missionId)?.landedAt != null) continue;
      const how = f.stopped ? 'was stopped' : `exited (code ${f.exit.exitCode})`;
      inbox.tell(missionId, `${flightName(f)} ${how}.`);
      void missions.log(missionId, { kind: 'member', member: flightName(f), text: `It ${how}.` });
    }
  });
  registry.onHook((flightId: string, payload: HookPayload) => {
    if (payload.hook_event_name !== 'Stop') return;
    const f = registry.list().find((x) => x.id === flightId);
    const missionId = f?.constellation?.id;
    if (!f || f.role === 'director' || !missionId || !missions.get(missionId)) return;
    const said = payload.last_assistant_message?.trim().replace(/\s+/g, ' ').slice(0, 300);
    inbox.tell(missionId, `${flightName(f)} finished a turn${said ? `: ${said}` : '.'}`);
    void missions.log(missionId, {
      kind: 'member',
      member: flightName(f),
      text: `Finished a turn${said ? `: ${said}` : '.'}`,
    });
  });
}
