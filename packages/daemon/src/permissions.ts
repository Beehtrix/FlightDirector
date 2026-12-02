// Permissions through a mission (docs/SPEC.md, Flight Director, step 4): a mission flight's
// PermissionRequest hook is held open while the user answers on a card in the app. Claude Code
// shows its own prompt in the flight's tile at the same time; whichever answer comes first wins.
// Only the user answers: nothing here is reachable from an MCP tool.
import { randomUUID } from 'node:crypto';
import type { FlightInfo, HookPayload, PermissionAnswer, PermissionCard } from '@fd/shared';

/** How long a request is held: just under Claude Code's 600 second hook timeout. */
export const HOLD_MS = 590_000;

/** What a hook answer is: Claude Code's JSON, or {} for no decision (its own prompt decides). */
export type HookAnswer = Record<string, unknown>;

/**
 * "Allow like this": the same tool, and for Bash the same program (with its subcommand for
 * programs such as git), in a simple command only.
 */
export interface PermissionRule {
  tool: string;
  /** Bash and PowerShell: the words a command must start with. */
  words?: string[];
}

/** How many characters of a call a card carries (PermissionCard.summary). */
const MAX_SUMMARY = 1000;

type Input = Record<string, unknown> | undefined;

const text = (v: unknown) => (typeof v === 'string' ? v : '');

/** What a permission is for, in short: the command, file, or URL, and Claude's description. */
export function permissionSummary(payload: HookPayload): {
  tool: string;
  summary: string;
  description?: string;
} {
  const tool = payload.tool_name ?? 'a tool';
  const input = payload.tool_input as Input;
  const summary =
    text(input?.command) ||
    text(input?.file_path) ||
    text(input?.notebook_path) ||
    text(input?.url) ||
    text(input?.pattern) ||
    (input ? JSON.stringify(input) : '');
  const description = text(input?.description).trim();
  return {
    tool,
    summary: cutSummary(oneLine(summary)),
    ...(description ? { description: description.slice(0, 1000) } : {}),
  };
}

/**
 * A call on one line, with every line break marked: in a shell a new line starts a new command,
 * so "echo hi" followed by "rm -rf src" must never read as one harmless echo.
 */
export function oneLine(text: string): string {
  return text.trim().replace(/\s+/g, (space) => (/[\r\n]/.test(space) ? ' [new line] ' : ' '));
}

/** A summary that fits a card. A cut one says so, since the user decides on what they can read. */
export function cutSummary(summary: string): string {
  if (summary.length <= MAX_SUMMARY) return summary;
  const note = (left: number) =>
    ` ... (${left} more characters, not shown here: read all of it in the flight's tile)`;
  const kept = MAX_SUMMARY - note(summary.length).length;
  return `${summary.slice(0, kept)}${note(summary.length - kept)}`;
}

/** Programs whose first argument says what they do, so a rule names it too. */
const WITH_SUBCOMMAND = new Set([
  'git',
  'gh',
  'npm',
  'pnpm',
  'yarn',
  'npx',
  'docker',
  'cargo',
  'go',
  'dotnet',
  'kubectl',
]);

/**
 * Programs that only run another command (their arguments are the command), in Bash or
 * PowerShell. A rule for one would cover anything at all, so none is made.
 */
const RUNS_ANOTHER = new Set([
  'env',
  'sudo',
  'doas',
  'xargs',
  'time',
  'timeout',
  'nohup',
  'nice',
  'command',
  'builtin',
  'exec',
  'eval',
  'source',
  '.',
  'watch',
  'bash',
  'sh',
  'zsh',
  'dash',
  'wsl',
  'cmd',
  'powershell',
  'pwsh',
  'iex',
  'invoke-expression',
  'icm',
  'invoke-command',
  'start',
  'saps',
  'start-process',
]);

/** Subcommands that do the same: `pnpm exec <anything>`, `yarn dlx <anything>`. */
const RUNS_ANOTHER_SUBCOMMAND = new Set(['exec', 'dlx', 'x']);

/** A program's name as rules compare it: any case, without .exe, .cmd, or .bat. */
const programName = (word: string) => word.toLowerCase().replace(/\.(exe|cmd|bat)$/, '');

/** Whether a command's first word is one of RUNS_ANOTHER, however it is quoted or reached. */
function runsAnother(word: string): boolean {
  const bare = word.replace(/["']/g, '');
  return RUNS_ANOTHER.has(programName(bare.split(/[\\/]/).pop() ?? bare));
}

/**
 * The words a rule for this shell command would hold, or null when no rule can cover it: a
 * command that chains, pipes, redirects, substitutes, sets a variable, or spans lines could run
 * anything after a harmless start, and one whose program only runs another command (env, sudo,
 * bash -c, pnpm exec) is a different command every time, so each of those always gets its own
 * card.
 */
export function ruleWords(command: string): string[] | null {
  const trimmed = command.trim();
  if (!trimmed || /[;&|`$<>(){}\r\n]/.test(trimmed)) return null;
  // Spaces and tabs only, as the shell splits: any other white space is part of a word.
  const [program = '', second] = trimmed.split(/[ \t]+/);
  if (program.includes('=') || runsAnother(program)) return null;
  const first = programName(program);
  if (!WITH_SUBCOMMAND.has(first)) return [first];
  // No subcommand to name (git --version, or a bare git): too wide to allow as a kind.
  if (!second || second.startsWith('-')) return null;
  const sub = second.toLowerCase();
  return RUNS_ANOTHER_SUBCOMMAND.has(sub) ? null : [first, sub];
}

/** The tools that run a shell command, for which a rule names the program, not the whole tool. */
const SHELL_TOOLS = new Set(['Bash', 'PowerShell']);

/** The rule an "Allow like this" answer adds for this call, or null when none can cover it. */
export function ruleFor(tool: string, input: Input): PermissionRule | null {
  if (!SHELL_TOOLS.has(tool)) return { tool };
  const words = ruleWords(text(input?.command));
  return words ? { tool, words } : null;
}

export function matchesRule(rule: PermissionRule, tool: string, input: Input): boolean {
  if (rule.tool !== tool) return false;
  if (rule.words === undefined) return true;
  const words = ruleWords(text(input?.command));
  return words !== null && words.join(' ') === rule.words.join(' ');
}

/** What a rule covers, in words for the card. */
export function ruleText(rule: PermissionRule): string {
  return rule.words
    ? `every plain ${rule.words.join(' ')} command (one with a pipe, a chain, or a redirect still asks)`
    : `every ${rule.tool} call`;
}

export const allowAnswer = (): HookAnswer => ({
  hookSpecificOutput: { hookEventName: 'PermissionRequest', decision: { behavior: 'allow' } },
});

export const denyPermission = (message: string): HookAnswer => ({
  hookSpecificOutput: {
    hookEventName: 'PermissionRequest',
    decision: { behavior: 'deny', message },
  },
});

interface Pending {
  card: PermissionCard;
  missionId: string;
  input: Input;
  resolve: (answer: HookAnswer) => void;
  timer: ReturnType<typeof setTimeout>;
}

const sameInput = (a: Input, b: Input) => JSON.stringify(a ?? {}) === JSON.stringify(b ?? {});

/** The permission cards of every mission, and the answers waiting on them. */
export class PermissionDesk {
  readonly #pending = new Map<string, Pending>();
  readonly #rules = new Map<string, PermissionRule[]>();
  readonly #listeners = new Set<() => void>();
  readonly #holdMs: number;
  readonly #now: () => number;

  constructor(holdMs = HOLD_MS, now: () => number = Date.now) {
    this.#holdMs = holdMs;
    this.#now = now;
  }

  onChange(listener: () => void): void {
    this.#listeners.add(listener);
  }

  /** A mission's cards, oldest first. */
  cards(missionId: string): PermissionCard[] {
    return [...this.#pending.values()]
      .filter((p) => p.missionId === missionId)
      .map((p) => p.card)
      .sort((a, b) => a.askedAt - b.askedAt);
  }

  /**
   * A flight's permission request. Resolves to allow at once when an "Allow like this" rule of the
   * mission covers it (`auto` is true then); otherwise shows a card and resolves when the user
   * answers it, or with no decision once the request ends some other way or HOLD_MS passes.
   */
  ask(
    missionId: string,
    flight: FlightInfo,
    payload: HookPayload,
  ): { id: string | null; auto: boolean; answer: Promise<HookAnswer> } {
    const input = payload.tool_input as Input;
    const { tool, summary, description } = permissionSummary(payload);
    if ((this.#rules.get(missionId) ?? []).some((r) => matchesRule(r, tool, input))) {
      return { id: null, auto: true, answer: Promise.resolve(allowAnswer()) };
    }
    const id = randomUUID();
    const rule = ruleFor(tool, input);
    const card: PermissionCard = {
      id,
      flightId: flight.id,
      member: flight.name ?? flight.id,
      tool,
      summary,
      ...(description ? { description } : {}),
      ...(rule ? { like: ruleText(rule) } : {}),
      askedAt: this.#now(),
    };
    const answer = new Promise<HookAnswer>((resolve) => {
      const timer = setTimeout(() => this.#settle(id, {}), this.#holdMs);
      this.#pending.set(id, { card, missionId, input, resolve, timer });
    });
    this.#changed();
    return { id, auto: false, answer };
  }

  /** The user's answer on a card. Null when the card is gone (answered or ended already). */
  answer(id: string, a: PermissionAnswer): { missionId: string; card: PermissionCard } | null {
    const p = this.#pending.get(id);
    if (!p) return null;
    // A call no rule can cover is allowed this once.
    const rule = a.decision === 'allow-mission' ? ruleFor(p.card.tool, p.input) : null;
    if (rule) this.#rules.set(p.missionId, [...(this.#rules.get(p.missionId) ?? []), rule]);
    this.#settle(
      id,
      a.decision === 'deny'
        ? denyPermission(a.reason || 'The user denied this. Do not try to get around it.')
        : allowAnswer(),
    );
    return { missionId: p.missionId, card: p.card };
  }

  /**
   * A flight's request ended without a card answer: answered in its tile (its tool ran, its turn
   * ended), or the flight stopped. With `call`, only the card for that same call; otherwise all
   * of the flight's cards. Each is resolved with no decision.
   */
  clear(flightId: string, call?: { tool: string; input: Input }): void {
    for (const [id, p] of this.#pending) {
      if (p.card.flightId !== flightId) continue;
      if (call && (p.card.tool !== call.tool || !sameInput(p.input, call.input))) continue;
      this.#settle(id, {});
    }
  }

  /** The request behind a card went away (Claude Code stopped waiting). */
  drop(id: string): void {
    this.#settle(id, {});
  }

  /** Answer every held request with no decision (daemon shutdown). */
  dispose(): void {
    for (const id of [...this.#pending.keys()]) this.#settle(id, {});
  }

  #settle(id: string, answer: HookAnswer): void {
    const p = this.#pending.get(id);
    if (!p) return;
    clearTimeout(p.timer);
    this.#pending.delete(id);
    p.resolve(answer);
    this.#changed();
  }

  #changed(): void {
    for (const listener of this.#listeners) listener();
  }
}
