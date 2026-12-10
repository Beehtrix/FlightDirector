// The repeating quick action (docs/SPEC.md, Assistant, Autopilot): one of the Assistant's quick
// actions, typed to it every N minutes through the app's own prompt path. Only the user sets,
// changes, keeps, or stops it (its routes carry the app's token; no tool of the Assistant's reaches
// it). It fires only when the Assistant is free and, for a check, only when something needs it;
// a turn it started runs at Limited until that turn ends. settings.json only records it: every
// run starts with it off, and one saved there waits for the user's Keep or Stop.
import {
  type AssistantRepeat,
  assistantEnabled,
  type FlightInfo,
  fillQuickAction,
  type MissionInfo,
  type QuickAction,
  quickActionByKey,
  type RepeatState,
  repeatRefusal,
  type Settings,
} from '@fd/shared';
import type { ChangeJournal } from './changes.js';
import { RequestError } from './errors.js';

/** How often the repeat looks whether it is due. */
export const TICK_MS = 60_000;
/** How long a typed prompt may take to start a turn before the turn counts as never started. */
export const TURN_START_MS = 2 * 60_000;

export interface RepeatDeps {
  flights: () => FlightInfo[];
  missions: () => MissionInfo[];
  /** Whether the user is typing to this flight in its tile now. */
  hasDraft: (flightId: string) => boolean;
  /** Type a prompt into an idle or done flight, as the app does; false when it did not. */
  type: (flightId: string, text: string) => boolean;
  /** How many of the Assistant's asks wait on the user. */
  asksWaiting: () => number;
  settings: { get(): Promise<Settings>; put(next: Settings): Promise<void> };
  journal: ChangeJournal;
  log: (entry: { tool: string; text: string; outcome?: string }) => Promise<void>;
  now?: () => number;
}

/** An action that checks what changed: it fires only when something needs it. */
function isCheck(action: QuickAction): boolean {
  return action.id === 'needs-me' || /changes_since/.test(action.prompt);
}

const assistantOf = (flights: readonly FlightInfo[]) =>
  flights.find((f) => f.role === 'assistant') ?? null;

export class RepeatService {
  readonly #deps: RepeatDeps;
  readonly #now: () => number;
  readonly #listeners = new Set<() => void>();
  #repeat: AssistantRepeat | null = null;
  #pending: AssistantRepeat | null = null;
  #nextAt: number | null = null;
  #lastAt: number | null = null;
  /** The journal's cursor at the last fire (or when the repeat began): what the next check reads from. */
  #cursor: number | null = null;
  /** Why it waits, worked out on the last tick: the Assistant off or stopped, or its action gone. */
  #blocked: string | null = null;
  /** The last turn it started ended on an error: it waits for a turn without one, or Resume. */
  #error: string | null = null;
  /** When the repeat's own turn started; null when no such turn is open. */
  #turnAt: number | null = null;
  #turnSeen = false;
  #lastSkip: string | null = null;
  #timer: ReturnType<typeof setInterval> | null = null;

  constructor(deps: RepeatDeps) {
    this.#deps = deps;
    this.#now = deps.now ?? Date.now;
  }

  /** Read what settings.json recorded: it waits for the user's word, never fires by itself. */
  async load(): Promise<void> {
    const saved = (await this.#deps.settings.get()).assistant?.repeat;
    this.#pending = saved ?? null;
    this.#changed();
  }

  /** Look once a minute. */
  start(): void {
    this.#timer ??= setInterval(() => void this.tick(), TICK_MS);
    this.#timer.unref?.();
  }

  dispose(): void {
    if (this.#timer) clearInterval(this.#timer);
    this.#timer = null;
  }

  onChange(listener: () => void): void {
    this.#listeners.add(listener);
  }

  #changed(): void {
    for (const listener of this.#listeners) listener();
  }

  state(): RepeatState {
    return {
      repeat: this.#repeat,
      pending: this.#pending,
      paused: this.#repeat ? (this.#blocked ?? this.#error) : null,
      nextAt: this.#repeat ? this.#nextAt : null,
      lastAt: this.#lastAt,
    };
  }

  /** What settings.json should record: the repeat in force, or the one waiting for the user. */
  saved(): AssistantRepeat | undefined {
    return this.#repeat ?? this.#pending ?? undefined;
  }

  async #save(): Promise<void> {
    const settings = await this.#deps.settings.get();
    const { repeat: _old, ...assistant } = settings.assistant ?? {};
    const repeat = this.saved();
    const section = repeat ? { ...assistant, repeat } : assistant;
    const { assistant: _gone, ...rest } = settings;
    await this.#deps.settings.put(
      Object.keys(section).length ? { ...rest, assistant: section } : rest,
    );
  }

  /** The user sets the repeat: it may fire on the next look. Refused for an action that cannot repeat. */
  async set(next: AssistantRepeat): Promise<RepeatState> {
    const settings = await this.#deps.settings.get();
    const action = quickActionByKey(settings, next.action);
    if (!action) throw new RequestError(`There is no quick action "${next.action}" to repeat.`);
    const why = repeatRefusal(action, next.repo);
    if (why) throw new RequestError(`"${action.name}" cannot repeat: ${why}.`);
    this.#repeat =
      next.repo && /\{repo\}/.test(action.prompt)
        ? next
        : { action: next.action, minutes: next.minutes };
    this.#pending = null;
    this.#begin();
    await this.#save();
    await this.#deps.log({
      tool: 'repeat',
      text: `The user set "${action.name}" to repeat every ${next.minutes} minutes${this.#repeat.repo ? `, in ${this.#repeat.repo}` : ''}.`,
    });
    this.#changed();
    return this.state();
  }

  #begin(): void {
    // Running (not in a test that ticks by hand): the first look comes in a second, not a minute.
    if (this.#timer) setTimeout(() => void this.tick(), 1000).unref?.();
    this.#nextAt = this.#now();
    this.#cursor = this.#deps.journal.cursor();
    this.#error = null;
    this.#blocked = null;
    this.#lastSkip = null;
  }

  async stop(): Promise<RepeatState> {
    const had = this.#repeat ?? this.#pending;
    this.#repeat = null;
    this.#pending = null;
    this.#nextAt = null;
    this.#turnAt = null;
    await this.#save();
    if (had)
      await this.#deps.log({
        tool: 'repeat',
        text: `The user stopped the repeat of ${had.action}.`,
      });
    this.#changed();
    return this.state();
  }

  /** The user's answer after a restart: keep the saved repeat, or stop it. */
  async confirm(keep: boolean): Promise<RepeatState> {
    if (!keep || !this.#pending) return this.stop();
    this.#repeat = this.#pending;
    this.#pending = null;
    this.#begin();
    await this.#deps.log({
      tool: 'repeat',
      text: `The user kept the repeat of ${this.#repeat.action}.`,
    });
    this.#changed();
    return this.state();
  }

  /** The user lifts a pause from a turn that ended on an error. */
  resume(): RepeatState {
    this.#error = null;
    this.#changed();
    return this.state();
  }

  /** Whether the Assistant's turn now is one the repeat started: it runs at Limited until it ends. */
  inRepeatTurn(): boolean {
    if (this.#turnAt === null) return false;
    // Typed but never taken (it was busy after all): no turn of the repeat's is open.
    if (!this.#turnSeen && this.#now() - this.#turnAt > TURN_START_MS) this.#turnAt = null;
    return this.#turnAt !== null;
  }

  /** Called whenever the flights change: ends the repeat's turn, and pauses or resumes on errors. */
  flightsChanged(): void {
    const me = assistantOf(this.#deps.flights());
    if (!me) return;
    const ended =
      (me.status === 'done' || me.status === 'idle') && me.statusSince > (this.#turnAt ?? -1);
    if (this.#turnAt !== null) {
      if (me.status === 'working' || me.status === 'needs-you') this.#turnSeen = true;
      if (me.exit || (this.#turnSeen && ended)) {
        this.#turnAt = null;
        if (me.turnError && this.#repeat) {
          this.#error = `the Assistant's last check ended on an error: ${me.turnError}`;
          void this.#deps.log({ tool: 'repeat', text: 'Paused', outcome: this.#error });
          this.#changed();
        }
        return;
      }
    }
    // Any later turn of the Assistant's without an error lifts the pause.
    if (this.#error && ended && !me.turnError && me.statusSince > (this.#lastAt ?? 0)) {
      this.#error = null;
      void this.#deps.log({ tool: 'repeat', text: 'Resumed after a turn without an error' });
      this.#changed();
    }
  }

  async #skip(why: string | null): Promise<void> {
    if (why === this.#lastSkip) return;
    this.#lastSkip = why;
    if (why) await this.#deps.log({ tool: 'repeat', text: 'Waiting', outcome: why });
  }

  /** Look whether the repeat is due, and fire it when it may. */
  async tick(): Promise<void> {
    const repeat = this.#repeat;
    if (!repeat) return;
    const settings = await this.#deps.settings.get();
    const flights = this.#deps.flights();
    const me = assistantOf(flights);
    const action = quickActionByKey(settings, repeat.action);
    const blocked = !assistantEnabled(settings)
      ? 'the Assistant is off (Settings, Assistant)'
      : !me || me.exit
        ? 'the Assistant is stopped'
        : !action
          ? `its quick action "${repeat.action}" was hidden or removed`
          : null;
    if (blocked !== this.#blocked) {
      this.#blocked = blocked;
      this.#changed();
    }
    if (blocked || !me || !action || this.#error) return void this.#skip(blocked ?? this.#error);
    const now = this.#now();
    if (this.#nextAt !== null && now < this.#nextAt) return;
    const busy =
      me.status !== 'idle' && me.status !== 'done'
        ? `the Assistant is ${me.status}`
        : this.#deps.asksWaiting() > 0
          ? 'the Assistant waits on your answer to a card'
          : this.#deps.hasDraft(me.id)
            ? 'you are typing to the Assistant'
            : this.inRepeatTurn()
              ? 'its last check is still running'
              : null;
    if (busy) return void this.#skip(busy);
    if (
      isCheck(action) &&
      !this.#deps.journal.relevantSince(this.#cursor ?? undefined, {
        flights,
        missions: this.#deps.missions(),
      })
    ) {
      // Nothing needs it: look again next minute, at no cost, and fire once something does.
      return void this.#skip(null);
    }
    const filled = fillQuickAction(action.prompt, repeat.repo ? { repo: repeat.repo } : {});
    if (!filled) return void this.#skip(`"${action.name}" cannot be filled in`);
    const cursor = this.#cursor ?? this.#deps.journal.cursor();
    const text = `${filled.text}\n\n(Repeating every ${repeat.minutes} minutes. What changed since the last check: changes_since with cursor ${cursor}.)`;
    if (!this.#deps.type(me.id, text))
      return void this.#skip('the Assistant did not take the prompt');
    this.#turnAt = now;
    this.#turnSeen = false;
    this.#lastAt = now;
    this.#nextAt = now + repeat.minutes * 60_000;
    this.#cursor = this.#deps.journal.cursor();
    this.#lastSkip = null;
    await this.#deps.log({
      tool: 'repeat',
      text: `Typed "${action.name}" (every ${repeat.minutes} minutes)`,
    });
    this.#changed();
  }
}
