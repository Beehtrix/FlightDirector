// The Assistant log (docs/SPEC.md, Assistant): every action the Assistant takes in the app, one
// JSON line each in the app's data, marked "by Assistant", with the text it sent. It stays on
// this machine: the diagnostics report does not read it.
import { appendFile, mkdir, rename, stat } from 'node:fs/promises';
import path from 'node:path';
import { z } from 'zod';
import { readTail } from './missions.js';

/**
 * The longest line: a prompt the Assistant typed is kept whole (20,000 characters at most), with
 * room for what it was typed to.
 */
export const MAX_LOG_TEXT = 24_000;

export const AssistantLogEntry = z.object({
  at: z.number(),
  by: z.literal('Assistant'),
  /** The tool it used: start_launch, prompt_flight, and so on. */
  tool: z.string().max(64),
  /** What it did, in words, with the text it sent. */
  text: z.string().max(MAX_LOG_TEXT),
  /** How it ended when that is not plain from the text: refused, denied, failed. */
  outcome: z.string().max(200).optional(),
});
export type AssistantLogEntry = z.infer<typeof AssistantLogEntry>;

/** Past this size the log starts again; the one before it is kept beside it as `.old`. */
export const MAX_ASSISTANT_LOG_BYTES = 4 * 1024 * 1024;
/** How many lines one read gives, and how much of the file it looks at. */
export const MAX_LOG_READ = 200;
const MAX_LOG_READ_BYTES = 1024 * 1024;
/** How many lines are kept when there is no file (tests, a daemon without a data folder). */
const MAX_MEMORY = 2000;

export class AssistantLog {
  readonly #file: string | null;
  readonly #now: () => number;
  #memory: AssistantLogEntry[] = [];
  /** Writes go one after another, so lines never interleave and the size check is true. */
  #queue: Promise<void> = Promise.resolve();

  constructor(file: string | null, now: () => number = Date.now) {
    this.#file = file;
    this.#now = now;
  }

  /** Add a line. A log that cannot be written is reported, never thrown. */
  add(entry: { tool: string; text: string; outcome?: string | undefined }): Promise<void> {
    const line = AssistantLogEntry.parse({
      at: this.#now(),
      by: 'Assistant',
      tool: entry.tool.slice(0, 64),
      text: entry.text.slice(0, MAX_LOG_TEXT),
      ...(entry.outcome ? { outcome: entry.outcome.slice(0, 200) } : {}),
    });
    const file = this.#file;
    if (!file) {
      this.#memory = [...this.#memory, line].slice(-MAX_MEMORY);
      return Promise.resolve();
    }
    this.#queue = this.#queue
      .then(async () => {
        await mkdir(path.dirname(file), { recursive: true });
        const size = await stat(file).then(
          (s) => s.size,
          () => 0,
        );
        if (size > MAX_ASSISTANT_LOG_BYTES) await rename(file, oldLog(file));
        await appendFile(file, `${JSON.stringify(line)}\n`, 'utf8');
      })
      .catch((err: unknown) => console.error('daemon: could not write the Assistant log:', err));
    return this.#queue;
  }

  /**
   * The newest lines, oldest first: at most `keep`, from at most the last MAX_LOG_READ_BYTES of
   * the file. A line that is not a log entry is skipped; a log that cannot be read is empty.
   */
  async read(keep = MAX_LOG_READ): Promise<AssistantLogEntry[]> {
    if (!this.#file) return this.#memory.slice(-keep);
    await this.#queue;
    const tail = await readTail(this.#file, MAX_LOG_READ_BYTES).catch(() => null);
    if (!tail) return [];
    // Cut part way into the file, its first line is only the rest of one.
    const whole = tail.cut
      ? tail.text.slice(tail.text.indexOf('\n') + 1 || tail.text.length)
      : tail.text;
    return whole
      .split('\n')
      .filter(Boolean)
      .slice(-keep)
      .flatMap((line) => {
        try {
          const parsed = AssistantLogEntry.safeParse(JSON.parse(line));
          return parsed.success ? [parsed.data] : [];
        } catch {
          return [];
        }
      });
  }

  /** The lines kept in memory, when there is no file. */
  memory(): AssistantLogEntry[] {
    return [...this.#memory];
  }

  /** Resolves once every line added so far is written. */
  settled(): Promise<void> {
    return this.#queue;
  }
}

/** Where the log before this one is kept: `assistant-log.old.jsonl` beside `assistant-log.jsonl`. */
export function oldLog(file: string): string {
  const { dir, name, ext } = path.parse(file);
  return path.join(dir, `${name}.old${ext}`);
}
