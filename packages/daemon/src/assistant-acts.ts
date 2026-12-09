// The Assistant's act tools (docs/SPEC.md, Assistant): what it can do in the app, each through a
// service the app's own routes use, none by running a command. In Limited (the only level so far)
// the limits in assistant-limits.ts decide each call from the request and the user's settings:
// within them it runs, past them it becomes a card the user answers (assistant-asks.ts), and what
// could answer for the user is refused outright. Every action is written to the Assistant log.
import {
  ABSOLUTE_PATH,
  BranchName,
  CreateFlightRequest,
  CreateMissionRequest,
  errorText,
  FirstPrompt,
  FlightId,
  type FlightInfo,
  FlightName,
  type FlightStatus,
  type FlightWorktree,
  MAX_MEMBER_CAP,
  type MissionInfo,
  PERMISSION_MODES,
  type Settings,
} from '@fd/shared';
import { z } from 'zod';
import type { AskOutcome } from './assistant-asks.js';
import { launchNeedsUser, missionNeedsUser, promptRefusal } from './assistant-limits.js';
import { badArguments, type ToolResult } from './director.js';
import { RequestError } from './errors.js';
import { FlightError } from './flights.js';

/** How many flights one start_launch starts at most. */
export const MAX_LAUNCH_ROWS = 8;

const folder = z.string().max(1024).regex(ABSOLUTE_PATH, 'must be an absolute path');
const mode = z.enum(PERMISSION_MODES);
const model = z.string().trim().min(1).max(100);
const why = z.string().trim().min(1).max(1000);

const LaunchRow = z.object({
  folder,
  name: FlightName.optional(),
  prompt: FirstPrompt.optional(),
  mode: mode.optional(),
  model: model.optional(),
  addDirs: z.array(folder).max(8).optional(),
  worktree: z.object({ branch: BranchName, base: BranchName.optional() }).optional(),
});
type LaunchRow = z.infer<typeof LaunchRow>;

/** Each act tool's arguments, checked before it runs. They must say what ACT_TOOLS tells the model. */
export const ACT_INPUTS = {
  start_launch: z.object({ flights: z.array(LaunchRow).min(1).max(MAX_LAUNCH_ROWS), why }),
  start_mission: z.object({
    repo: folder,
    goal: z.string().trim().min(1).max(8000),
    name: z.string().trim().min(1).max(80).optional(),
    base: BranchName.optional(),
    mode: mode.optional(),
    model: model.optional(),
    cap: z.number().int().min(1).max(MAX_MEMBER_CAP).optional(),
    why,
  }),
  prompt_flight: z.object({ flight: FlightId, text: z.string().trim().min(1).max(20_000) }),
  stop_flight: z.object({ flight: FlightId }),
  close_flight: z.object({ flight: FlightId, why }),
  remove_worktree: z.object({ flight: FlightId, why }),
  ask_user: z.object({ what: z.string().trim().min(1).max(300), why }),
} satisfies Record<string, z.ZodType>;

const text = (maxLength: number) => ({ type: 'string', maxLength });
const WHY = {
  ...text(1000),
  description: 'Why, in a sentence the user can check. It is shown to them and kept in the log.',
};
const MODE = { type: 'string', enum: [...PERMISSION_MODES] };

/** The act tools, as MCP lists them. */
export const ACT_TOOLS = [
  {
    name: 'start_launch',
    description: `Start one to ${MAX_LAUNCH_ROWS} flights, as the Launch dialog does: each in a folder, optionally with a name, a first prompt, a model, extra folders (addDirs), and its own git worktree on a branch (worktree.branch, from worktree.base or the checked-out branch). Leave mode unset to use the user's own permission mode, or choose plan. Any other mode, a whole drive, or the user's home folder is put to the user as a card first, and starts only if they allow it.`,
    inputSchema: {
      type: 'object',
      properties: {
        flights: {
          type: 'array',
          minItems: 1,
          maxItems: MAX_LAUNCH_ROWS,
          items: {
            type: 'object',
            properties: {
              folder: text(1024),
              name: text(80),
              prompt: text(20_000),
              mode: MODE,
              model: text(100),
              addDirs: { type: 'array', maxItems: 8, items: text(1024) },
              worktree: {
                type: 'object',
                properties: { branch: text(200), base: text(200) },
                required: ['branch'],
                additionalProperties: false,
              },
            },
            required: ['folder'],
            additionalProperties: false,
          },
        },
        why: WHY,
      },
      required: ['flights', 'why'],
      additionalProperties: false,
    },
  },
  {
    name: 'start_mission',
    description:
      "Start a mission: a Flight Director plans a crew for the goal in one repo. The user still approves its plan in the app before anything starts. Unset options use the user's mission defaults from Settings. A mode looser than that default, a whole drive, or the home folder is put to the user as a card first.",
    inputSchema: {
      type: 'object',
      properties: {
        repo: text(1024),
        goal: text(8000),
        name: text(80),
        base: text(200),
        mode: MODE,
        model: text(100),
        cap: { type: 'integer', minimum: 1, maximum: MAX_MEMBER_CAP },
        why: WHY,
      },
      required: ['repo', 'goal', 'why'],
      additionalProperties: false,
    },
  },
  {
    name: 'prompt_flight',
    description:
      'Type a prompt into a flight that is idle or done, as the user would. Text only. Refused while the flight is working, starting, or waiting on the user (only they answer its permission prompts and questions), and for text that starts with /, !, or #, which Claude Code reads as a command. flight is an id from app_status.',
    inputSchema: {
      type: 'object',
      properties: { flight: { type: 'string' }, text: text(20_000) },
      required: ['flight', 'text'],
      additionalProperties: false,
    },
  },
  {
    name: 'stop_flight',
    description:
      'Stop a running flight. It stays in the list and can be resumed with its conversation.',
    inputSchema: {
      type: 'object',
      properties: { flight: { type: 'string' } },
      required: ['flight'],
      additionalProperties: false,
    },
  },
  {
    name: 'close_flight',
    description:
      'Take an exited flight off the list. The user is asked first, with a card; it is closed only if they allow it.',
    inputSchema: {
      type: 'object',
      properties: { flight: { type: 'string' }, why: WHY },
      required: ['flight', 'why'],
      additionalProperties: false,
    },
  },
  {
    name: 'remove_worktree',
    description:
      'Delete the worktree folder of an exited flight that is in no mission (its branch stays). The user is asked first, with a card. A worktree with uncommitted changes is kept, and the answer says how many.',
    inputSchema: {
      type: 'object',
      properties: { flight: { type: 'string' }, why: WHY },
      required: ['flight', 'why'],
      additionalProperties: false,
    },
  },
  {
    name: 'ask_user',
    description:
      'Ask the user to allow something you may not do yourself, with a card that says what and why and has Allow and Deny. Answers allowed, denied, or that they have not answered. Use it before telling them to do something by hand.',
    inputSchema: {
      type: 'object',
      properties: { what: text(300), why: WHY },
      required: ['what', 'why'],
      additionalProperties: false,
    },
  },
] as const;

/** What the act tools use: the daemon's own services, each as the app's routes call it. */
export interface AssistantActServices {
  flights: () => FlightInfo[];
  settings: () => Promise<Settings>;
  /** The user's home folder, which no flight of the Assistant's starts in unasked. */
  home: string;
  ask: (what: string, why: string) => Promise<AskOutcome>;
  log: (entry: { tool: string; text: string; outcome?: string }) => Promise<void>;
  startFlight: (body: CreateFlightRequest) => Promise<FlightInfo>;
  startMission: (
    body: CreateMissionRequest,
  ) => Promise<{ mission: MissionInfo; director: FlightInfo }>;
  /** Types a prompt as the app does; answers whether it was sent, or the status that refused it. */
  prompt: (flightId: string, text: string) => { sent: boolean; status: FlightStatus | null };
  stop: (flightId: string) => void;
  close: (flightId: string) => void;
  /** Null once the worktree is gone, or why it was kept. */
  removeWorktree: (
    target: Pick<FlightWorktree, 'repo' | 'path'>,
  ) => Promise<{ error: string; changes?: number } | null>;
}

const error = (text: string): ToolResult => ({ text, isError: true });
const ok = (value: unknown): ToolResult => ({
  text: typeof value === 'string' ? value : JSON.stringify(value),
});

/** What the Assistant is told when a card did not end in Allow. */
function notAllowed(outcome: Exclude<AskOutcome, 'allow'>): ToolResult {
  if (outcome === 'deny') {
    return error(
      'The user said no on the card. Do not do it another way; tell them it was not done.',
    );
  }
  if (outcome === 'timeout') {
    return error(
      'The user has not answered the card, and it has gone. Nothing was done. Tell them what you wanted to do and wait for them to ask again.',
    );
  }
  return error(
    'The card could not be shown (too many are waiting already, or FlightDirector is closing). Nothing was done.',
  );
}

const label = (f: FlightInfo) => f.name ?? f.worktree?.branch ?? f.cwd;

/** Claude's flags for a mode, a model, and extra folders, as the Launch dialog writes them. */
function claudeArgs(row: { mode?: string; model?: string; addDirs?: readonly string[] }): string[] {
  return [
    ...(row.mode ? ['--permission-mode', row.mode] : []),
    ...(row.model ? ['--model', row.model] : []),
    ...(row.addDirs ?? []).flatMap((dir) => ['--add-dir', dir]),
  ];
}

const describeRow = (row: LaunchRow) =>
  `${row.name ?? row.worktree?.branch ?? 'a flight'} in ${row.folder}${row.mode ? ` (mode ${row.mode})` : ''}${row.addDirs?.length ? `, with ${row.addDirs.join(', ')}` : ''}`;

/**
 * Run one of the Assistant's act tools for `me`, the Assistant's own flight. A refusal, a card the
 * user did not allow, and a start that failed are errors the model can read; nothing throws for
 * what the model sent.
 */
export async function callAssistantAct(
  s: AssistantActServices,
  me: FlightInfo,
  tool: string,
  args: Record<string, unknown>,
): Promise<ToolResult> {
  if (!Object.hasOwn(ACT_INPUTS, tool)) return error(`Unknown tool: ${tool}`);
  const name = tool as keyof typeof ACT_INPUTS;
  const checked = ACT_INPUTS[name].safeParse(args);
  if (!checked.success) return error(badArguments(tool, checked.error));
  /** A flight the Assistant may act on: any but its own and the sign-in. */
  const target = (id: string): FlightInfo | null =>
    s.flights().find((f) => f.id === id && f.id !== me.id && !f.signIn) ?? null;
  const unknown = (id: string) => error(`No flight has the id ${id}. app_status lists them.`);
  const refused = async (text: string, why: string): Promise<ToolResult> => {
    await s.log({ tool, text, outcome: `refused: ${why}` });
    return error(`Not done: ${why}.`);
  };
  /** Put a card to the user; null when they allowed it, else what to answer. */
  const needsUser = async (what: string, why: string): Promise<ToolResult | null> => {
    const outcome = await s.ask(what, why);
    await s.log({ tool, text: `Asked: ${what} (${why})`, outcome });
    return outcome === 'allow' ? null : notAllowed(outcome);
  };

  switch (name) {
    case 'start_launch': {
      const input = checked.data as z.infer<typeof ACT_INPUTS.start_launch>;
      // Each row is what the app's own route would take, checked as it checks it.
      const bodies: CreateFlightRequest[] = [];
      for (const row of input.flights) {
        const body = CreateFlightRequest.safeParse({
          cwd: row.folder,
          ...(row.name ? { name: row.name } : {}),
          ...(row.prompt ? { prompt: row.prompt } : {}),
          args: claudeArgs(row),
          ...(row.worktree ? { worktree: row.worktree } : {}),
        });
        if (!body.success) return error(badArguments(tool, body.error));
        bodies.push(body.data);
      }
      const reasons = [...new Set(input.flights.flatMap((row) => launchNeedsUser(row, s.home)))];
      if (reasons.length > 0) {
        const what = `Start ${input.flights.map(describeRow).join('; ')}`;
        const stop = await needsUser(
          what,
          `${input.why} It asks because ${reasons.join(', and ')}.`,
        );
        if (stop) return stop;
      }
      const started: { id: string; name: string; folder: string }[] = [];
      const failed: { folder: string; error: string }[] = [];
      for (const [i, body] of bodies.entries()) {
        const row = input.flights[i] as LaunchRow;
        try {
          const flight = await s.startFlight(body);
          started.push({ id: flight.id, name: label(flight), folder: flight.cwd });
          await s.log({
            tool,
            text: `Started ${describeRow(row)}${row.prompt ? `, with the prompt: ${row.prompt}` : ''}. ${input.why}`,
          });
        } catch (err) {
          if (!(err instanceof FlightError) && !(err instanceof RequestError)) throw err;
          failed.push({ folder: row.folder, error: err.message });
          await s.log({
            tool,
            text: `Start ${describeRow(row)}`,
            outcome: `failed: ${err.message}`,
          });
        }
      }
      const out = { started, ...(failed.length ? { failed } : {}) };
      return started.length > 0 ? ok(out) : error(JSON.stringify(out));
    }
    case 'start_mission': {
      const input = checked.data as z.infer<typeof ACT_INPUTS.start_mission>;
      const defaults = (await s.settings()).missionDefaults ?? {};
      // Unset options start from the user's mission defaults, as the dialog's Advanced does.
      const used = {
        mode: input.mode ?? defaults.mode,
        model: input.model ?? defaults.model,
        cap: input.cap ?? defaults.cap,
      };
      const body = CreateMissionRequest.safeParse({
        repo: input.repo,
        goal: input.goal,
        ...(input.name ? { name: input.name } : {}),
        ...(input.base ? { base: input.base } : {}),
        args: claudeArgs(used),
        ...(used.cap ? { cap: used.cap } : {}),
      });
      if (!body.success) return error(badArguments(tool, body.error));
      const what = `Start a mission in ${input.repo}${input.mode ? ` (mode ${input.mode})` : ''}: ${input.goal}`;
      // Only a mode the Assistant chose is checked: the user's own default is theirs.
      const reasons = missionNeedsUser(
        { repo: input.repo, mode: input.mode },
        defaults.mode,
        s.home,
      );
      if (reasons.length > 0) {
        const stop = await needsUser(
          what,
          `${input.why} It asks because ${reasons.join(', and ')}.`,
        );
        if (stop) return stop;
      }
      try {
        const { mission, director } = await s.startMission(body.data);
        await s.log({ tool, text: `${what}. ${input.why}` });
        return ok({
          mission: mission.id,
          name: mission.name,
          director: director.id,
          next: 'The Director proposes a plan. The user approves it in the app before any member starts.',
        });
      } catch (err) {
        if (!(err instanceof FlightError) && !(err instanceof RequestError)) throw err;
        await s.log({ tool, text: what, outcome: `failed: ${err.message}` });
        return error(`The mission did not start: ${err.message}`);
      }
    }
    case 'prompt_flight': {
      const input = checked.data as z.infer<typeof ACT_INPUTS.prompt_flight>;
      const flight = target(input.flight);
      if (!flight) return unknown(input.flight);
      const typed = `Type to ${label(flight)}: ${input.text}`;
      const no = promptRefusal(input.text, flight.status, flight.exit !== null);
      if (no) return refused(typed, no);
      const { sent, status } = s.prompt(flight.id, input.text);
      // Its status changed between the look and the typing: the registry's own rule held.
      if (!sent) return refused(typed, `that flight is ${status ?? 'gone'} now`);
      await s.log({ tool, text: `Typed to ${label(flight)}: ${input.text}` });
      return ok(`Typed to ${label(flight)}. flight_detail shows what it answers.`);
    }
    case 'stop_flight': {
      const input = checked.data as z.infer<typeof ACT_INPUTS.stop_flight>;
      const flight = target(input.flight);
      if (!flight) return unknown(input.flight);
      if (flight.exit) return error(`${label(flight)} has already ended.`);
      try {
        s.stop(flight.id);
      } catch (err) {
        await s.log({ tool, text: `Stop ${label(flight)}`, outcome: `failed: ${errorText(err)}` });
        return error(`${label(flight)} could not be stopped: ${errorText(err)}`);
      }
      await s.log({ tool, text: `Stopped ${label(flight)}` });
      return ok(`Stopped ${label(flight)}. It can be resumed with its conversation.`);
    }
    case 'close_flight': {
      const input = checked.data as z.infer<typeof ACT_INPUTS.close_flight>;
      const flight = target(input.flight);
      if (!flight) return unknown(input.flight);
      if (!flight.exit) {
        return error(
          `${label(flight)} is still running. Only an exited flight can be closed; stop_flight ends it.`,
        );
      }
      const stop = await needsUser(
        `Close the flight ${label(flight)} (take it off the list)`,
        input.why,
      );
      if (stop) return stop;
      try {
        s.close(flight.id);
      } catch (err) {
        if (!(err instanceof FlightError)) throw err;
        await s.log({ tool, text: `Close ${label(flight)}`, outcome: `failed: ${err.message}` });
        return error(`${label(flight)} was not closed: ${err.message}`);
      }
      await s.log({ tool, text: `Closed ${label(flight)}. ${input.why}` });
      return ok(`Closed ${label(flight)}.`);
    }
    case 'remove_worktree': {
      const input = checked.data as z.infer<typeof ACT_INPUTS.remove_worktree>;
      const flight = target(input.flight);
      if (!flight) return unknown(input.flight);
      if (!flight.worktree || flight.worktreeRemoved) {
        return error(`${label(flight)} has no worktree to remove.`);
      }
      // A mission removes its own worktrees when it lands or is abandoned.
      if (flight.constellation) {
        return error(`${label(flight)} is in a mission, which cleans up its own worktrees.`);
      }
      if (!flight.exit) {
        return error(`${label(flight)} is still running in its worktree. Stop it first.`);
      }
      const { repo, path: folderPath, branch } = flight.worktree;
      const what = `Delete the worktree folder ${folderPath} (the branch ${branch} stays)`;
      const stop = await needsUser(what, input.why);
      if (stop) return stop;
      const kept = await s.removeWorktree({ repo, path: folderPath });
      if (kept) {
        const whyKept = kept.changes
          ? `it has ${kept.changes} uncommitted change${kept.changes === 1 ? '' : 's'}`
          : kept.error;
        await s.log({ tool, text: what, outcome: `kept: ${whyKept}` });
        return error(`The worktree was kept: ${whyKept}.`);
      }
      await s.log({ tool, text: `${what}. ${input.why}` });
      return ok(`Removed the worktree ${folderPath}. The branch ${branch} is still there.`);
    }
    case 'ask_user': {
      const input = checked.data as z.infer<typeof ACT_INPUTS.ask_user>;
      const stop = await needsUser(input.what, input.why);
      return stop ?? ok('The user allowed it.');
    }
  }
}
