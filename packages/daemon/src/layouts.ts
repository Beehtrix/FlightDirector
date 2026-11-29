import { readFile } from 'node:fs/promises';
import { LaunchesState, LayoutsState, Settings } from '@fd/shared';
import type { z } from 'zod';
import { JsonFileWriter } from './json-file.js';

/**
 * One JSON document in the app's userData folder, validated with a schema. A missing, corrupt, or
 * invalid file reads as `empty`, since losing it must never stop the daemon. With no file (tests,
 * a daemon started without FD_DATA_DIR) the document lives in memory only.
 */
export class JsonStore<T> {
  readonly #file: string | null;
  readonly #schema: z.ZodType<T>;
  readonly #empty: T;
  readonly #writer: JsonFileWriter | null;
  #memory: T;

  constructor(file: string | null, schema: z.ZodType<T>, empty: T) {
    this.#file = file;
    this.#schema = schema;
    this.#empty = empty;
    this.#memory = empty;
    this.#writer = file ? new JsonFileWriter(file) : null;
  }

  async get(): Promise<T> {
    if (!this.#file) return this.#memory;
    await this.#writer?.settled();
    let raw: string;
    try {
      raw = await readFile(this.#file, 'utf8');
    } catch {
      return this.#empty;
    }
    try {
      return this.#schema.parse(JSON.parse(raw));
    } catch {
      return this.#empty;
    }
  }

  put(value: T): Promise<void> {
    if (!this.#writer) {
      this.#memory = value;
      return Promise.resolve();
    }
    return this.#writer.write(value);
  }
}

/** layouts.json: the last board, saved layouts, and the git panel's state. */
export class LayoutStore extends JsonStore<LayoutsState> {
  constructor(file: string | null) {
    super(file, LayoutsState, { last: null, saved: [] });
  }
}

/** settings.json: the user's hotkey overrides. */
export class SettingsStore extends JsonStore<Settings> {
  constructor(file: string | null) {
    super(file, Settings, {});
  }
}

/** launches.json: the user's saved launches. */
export class LaunchStore extends JsonStore<LaunchesState> {
  constructor(file: string | null) {
    super(file, LaunchesState, { launches: [] });
  }
}
