import { readFile } from 'node:fs/promises';
import { LayoutsState } from '@fd/shared';
import { JsonFileWriter } from './json-file.js';

const EMPTY: LayoutsState = { last: null, saved: [] };

/**
 * Saved board layouts, kept as JSON in the app's userData folder. A missing, corrupt, or invalid
 * file reads as empty, since losing layouts must never stop the daemon. With no file (tests, a
 * daemon started without FD_DATA_DIR) layouts live in memory only.
 */
export class LayoutStore {
  readonly #file: string | null;
  readonly #writer: JsonFileWriter | null;
  #memory: LayoutsState = EMPTY;

  constructor(file: string | null) {
    this.#file = file;
    this.#writer = file ? new JsonFileWriter(file) : null;
  }

  async get(): Promise<LayoutsState> {
    if (!this.#file) return this.#memory;
    await this.#writer?.settled();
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
    if (!this.#writer) {
      this.#memory = state;
      return Promise.resolve();
    }
    return this.#writer.write(state);
  }
}
