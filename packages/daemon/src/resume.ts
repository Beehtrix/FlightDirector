import { readFile } from 'node:fs/promises';
import { type FlightInfo, FlightRecord } from '@fd/shared';
import { z } from 'zod';
import { JsonFileWriter } from './json-file.js';

const Records = z.array(FlightRecord);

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
      pending = Records.parse(JSON.parse(await readFile(file, 'utf8')));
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
      void this.#save();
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
    return this.#writer.write([...this.#pending, ...this.#live]);
  }
}

/** This run's resumable flights: still running, with a Claude session id. */
export function resumableRecords(flights: readonly FlightInfo[], now: number): FlightRecord[] {
  return flights
    .filter((f) => f.status !== 'exited' && f.status !== 'error' && f.sessionId !== null)
    .map((f) => ({
      id: f.id,
      cwd: f.cwd,
      args: f.args,
      sessionId: f.sessionId as string,
      savedAt: now,
    }));
}
