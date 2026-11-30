// The daemon's stderr, kept on disk. A packaged Windows app has no console, so without this the
// daemon's messages (a store file set aside, a failed save, a crash) would be lost. It does not
// import electron, so it can be unit tested.
import { appendFileSync, mkdirSync, renameSync, statSync } from 'node:fs';
import path from 'node:path';

/** The log file in `dir`. When it passes `maxBytes` it becomes `daemon.old.log` and starts over. */
export class DaemonLog {
  readonly file: string;
  readonly #old: string;
  readonly #maxBytes: number;
  #size = 0;
  /** The end of what this run wrote, for the crash dialog. */
  #recent = '';

  constructor(dir: string, maxBytes = 1024 * 1024) {
    this.file = path.join(dir, 'daemon.log');
    this.#old = path.join(dir, 'daemon.old.log');
    this.#maxBytes = maxBytes;
    try {
      mkdirSync(dir, { recursive: true });
      this.#size = statSync(this.file).size;
    } catch {
      this.#size = 0;
    }
  }

  /** Start a new run: a header line, and an empty tail for the crash dialog. */
  start(now = new Date()): void {
    this.#recent = '';
    this.#append(`--- daemon started ${now.toISOString()} ---\n`);
  }

  /** Append daemon output. Logging never throws: a full disk must not break the app. */
  write(chunk: string | Buffer): void {
    const text = chunk.toString();
    this.#recent = (this.#recent + text).slice(-8192);
    this.#append(text);
  }

  /** The last `n` lines this run wrote. */
  tail(n: number): string {
    return lastLines(this.#recent, n);
  }

  #append(text: string): void {
    try {
      const bytes = Buffer.byteLength(text);
      if (this.#size > 0 && this.#size + bytes > this.#maxBytes) {
        renameSync(this.file, this.#old);
        this.#size = 0;
      }
      appendFileSync(this.file, text);
      this.#size += bytes;
    } catch {
      // Best effort only.
    }
  }
}

/** The last `n` non-empty lines of `text`, joined with newlines. */
export function lastLines(text: string, n: number): string {
  if (n <= 0) return '';
  return text
    .split(/\r?\n/)
    .filter((line) => line.trim() !== '')
    .slice(-n)
    .join('\n');
}
