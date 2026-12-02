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
} from '@fd/shared';
import { type CreateOptions, type FlightRegistry, PROMPTABLE } from './flights.js';
import type { RunGit } from './git.js';
import type { SettingsStore } from './layouts.js';
import { type MissionRecord, type MissionService, missionFlights } from './missions.js';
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
}

const live = (f: FlightInfo) => f.exit === null;
const sameName = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase();
const flightName = (f: FlightInfo) => f.name ?? f.id;

/**
 * Notes FlightDirector types into a mission's Director, queued until it is idle or done (its
 * first prompt typed), then sent together as one prompt.
 */
export class DirectorInbox {
  readonly #registry: FlightRegistry;
  readonly #missions: MissionService;
  readonly #queued = new Map<string, string[]>();

  constructor(registry: FlightRegistry, missions: MissionService) {
    this.#registry = registry;
    this.#missions = missions;
    registry.onChange(() => this.flush());
  }

  /** Queue a note for a mission's Director and send it as soon as the Director can take it. */
  tell(missionId: string, text: string): void {
    this.#queued.set(missionId, [...(this.#queued.get(missionId) ?? []), text]);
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
      if (sent.length > 0) this.#queued.delete(missionId);
    }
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
      if (!mission.plan || !mission.approved) {
        return error('The plan is not approved yet. Wait for the user to approve it in the app.');
      }
      const member = mission.plan.members.find((m) => sameName(m.name, name));
      if (!member) {
        return error(
          `${name || 'That member'} is not in the approved plan (${mission.plan.members.map((m) => m.name).join(', ')}).`,
        );
      }
      if (memberFlight(mission, flights, member.name))
        return error(`${member.name} is already running.`);
      const running = missionFlights(mission.id, flights).members.filter(live).length;
      if (running >= mission.cap) {
        return error(
          `${running} members are running, the most this mission allows. Stop one first.`,
        );
      }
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
      if (!missions.get(missionId)) continue;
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
