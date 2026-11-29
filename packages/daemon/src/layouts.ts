import { readFile, rename, writeFile } from 'node:fs/promises';
import { LayoutsState } from '@fd/shared';

const EMPTY: LayoutsState = { last: null, saved: [] };

/**
 * Saved board layouts, kept as JSON in the app's userData folder. A missing, corrupt, or invalid
 * file reads as empty, since losing layouts must never stop the daemon. With no file (tests, a
 * daemon started without FD_DATA_DIR) layouts live in memory only.
 */
export class LayoutStore {
  readonly #file: string | null;
  #memory: LayoutsState = EMPTY;
  // Writes run one at a time, so a slow write cannot land after a newer one.
  #writing: Promise<void> = Promise.resolve();

  constructor(file: string | null) {
    this.#file = file;
  }

  async get(): Promise<LayoutsState> {
    if (!this.#file) return this.#memory;
    await this.#writing;
    let raw: string;
    try {
      raw = await readFile(this.#file, 'utf8');
    } catch {
      return EMPTY;
    }
    try {
      return LayoutsState.parse(JSON.parse(raw));
    } catch {
      return EMPTY;
    }
  }

  put(state: LayoutsState): Promise<void> {
    if (!this.#file) {
      this.#memory = state;
      return Promise.resolve();
    }
    const file = this.#file;
    // Write a temp file and rename it over the old one, so a crash never leaves half a file.
    const write = async () => {
      const tmp = `${file}.tmp`;
      await writeFile(tmp, JSON.stringify(state, null, 2), 'utf8');
      await rename(tmp, file);
    };
    this.#writing = this.#writing.then(write, write);
    return this.#writing;
  }
}
