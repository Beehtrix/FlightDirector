import { readFile } from 'node:fs/promises';
import { type FlightInfo, FlightRecord } from '@fd/shared';
import { JsonFileWriter } from './json-file.js';

/** How many previous flights are offered at most. Ignored offers would otherwise pile up. */
export const MAX_PENDING = 20;

/**
 * The previous flights worth offering: one record per Claude session (the newest), and only
 * the newest MAX_PENDING, in their saved order.
 */
export function carryOver(records: readonly FlightRecord[]): FlightRecord[] {
  const newest = new Map<string, FlightRecord>();
  for (const r of records) {
    const seen = newest.get(r.sessionId);
    if (!seen || r.savedAt >= seen.savedAt) newest.set(r.sessionId, r);
  }
  const keep = new Set(
    [...newest.values()].sort((a, b) => b.savedAt - a.savedAt).slice(0, MAX_PENDING),
  );
  return records.filter((r) => keep.has(r));
}

/** The records in a parsed flights.json that pass the schema; one bad record drops only itself. */
export function validRecords(json: unknown): FlightRecord[] {
  if (!Array.isArray(json)) return [];
  return json.flatMap((r) => {
    const parsed = FlightRecord.safeParse(r);
    return parsed.success ? [parsed.data] : [];
  });
}

/**
 * flights.json in userData: what can be resumed after a Quit, crash, or reboot (docs/SPEC.md,
 * Lifecycle). It holds the previous run's flights still pending (not yet resumed or dismissed)
 * followed by this run's live flights, and is rewritten on every change. A missing or corrupt
 * file means nothing to resume. Without a file (tests), nothing is kept.
 */
export class ResumeLog {
  readonly #writer: JsonFileWriter | null;
  #pending: FlightRecord[];
  #live: FlightRecord[] = [];
  #frozen = false;

  private constructor(writer: JsonFileWriter | null, pending: FlightRecord[]) {
    this.#writer = writer;
    this.#pending = pending;
  }

  static async open(file: string | null): Promise<ResumeLog> {
    if (!file) return new ResumeLog(null, []);
    let pending: FlightRecord[] = [];
    try {
      pending = carryOver(validRecords(JSON.parse(await readFile(file, 'utf8'))));
    } catch {
      // Missing or unreadable: nothing to resume.
    }
    return new ResumeLog(new JsonFileWriter(file), pending);
  }

  /** Previous flights waiting for the user to resume or dismiss them. */
  pending(): FlightRecord[] {
    return [...this.#pending];
  }

  /** Remove a pending record to resume it; null if there is none with that id. */
  take(id: string): FlightRecord | null {
    const record = this.#pending.find((r) => r.id === id) ?? null;
    if (record) {
      this.#pending = this.#pending.filter((r) => r !== record);
      this.#save().catch((err) => console.error('daemon: saving flights.json failed:', err));
    }
    return record;
  }

  /** Drop one pending record, or all of them. */
  dismiss(id?: string): Promise<void> {
    this.#pending = id === undefined ? [] : this.#pending.filter((r) => r.id !== id);
    return this.#save();
  }

  /** The current run's resumable flights (live, with a session id). */
  saveLive(live: FlightRecord[]): Promise<void> {
    this.#live = live;
    return this.#save();
  }

  /** Stop writing. Called before Quit stops the PTYs, so those flights stay resumable. */
  freeze(): void {
    this.#frozen = true;
  }

  /** Resolves once pending writes have finished. */
  settled(): Promise<void> {
    return this.#writer?.settled() ?? Promise.resolve();
  }

  #save(): Promise<void> {
    if (this.#frozen || !this.#writer) return Promise.resolve();
    // A resumed flight's session is live again; don't also keep it as pending.
    const liveSessions = new Set(this.#live.map((r) => r.sessionId));
    this.#pending = this.#pending.filter((r) => !liveSessions.has(r.sessionId));
    return this.#writer.write([...this.#pending, ...this.#live]);
  }
}

/** This run's resumable flights: still running, with a Claude session and a conversation. */
export function resumableRecords(flights: readonly FlightInfo[], now: number): FlightRecord[] {
  return flights
    .filter(
      (f) =>
        (f.stopped || (f.status !== 'exited' && f.status !== 'error')) &&
        f.sessionId !== null &&
        f.hasConversation,
    )
    .map((f) => ({
      id: f.id,
      cwd: f.cwd,
      args: f.args,
      sessionId: f.sessionId as string,
      muted: f.muted,
      ...(f.name ? { name: f.name } : {}),
      color: f.color,
      ...(f.worktree ? { worktree: f.worktree } : {}),
      savedAt: now,
    }));
}
