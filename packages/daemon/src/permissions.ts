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

/** "Allow like this": the same tool, and for Bash the same first word of the command. */
export interface PermissionRule {
  tool: string;
  firstWord?: string;
}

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
    summary: summary.replace(/\s+/g, ' ').trim().slice(0, 1000),
    ...(description ? { description: description.slice(0, 1000) } : {}),
  };
}

/** The first word of a shell command (its program), for "Allow like this". */
export function firstWord(command: string): string {
  return command.trim().split(/\s+/)[0]?.toLowerCase() ?? '';
}

/** The rule an "Allow like this" answer adds for this call. */
export function ruleFor(tool: string, input: Input): PermissionRule {
  return tool === 'Bash' ? { tool, firstWord: firstWord(text(input?.command)) } : { tool };
}

export function matchesRule(rule: PermissionRule, tool: string, input: Input): boolean {
  if (rule.tool !== tool) return false;
  return rule.firstWord === undefined || firstWord(text(input?.command)) === rule.firstWord;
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
    const card: PermissionCard = {
      id,
      flightId: flight.id,
      member: flight.name ?? flight.id,
      tool,
      summary,
      ...(description ? { description } : {}),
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
    if (a.decision === 'allow-mission') {
      const rule = ruleFor(p.card.tool, p.input);
      this.#rules.set(p.missionId, [...(this.#rules.get(p.missionId) ?? []), rule]);
    }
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
