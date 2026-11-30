import { readFile } from 'node:fs/promises';
import { GitPanelState, LaunchesState, LayoutsState, SavedLaunch, Settings } from '@fd/shared';
import type { z } from 'zod';
import { JsonFileWriter, keepAside } from './json-file.js';

/**
 * One JSON document in the app's userData folder, validated with a schema. A missing file reads
 * as `empty`. A corrupt or invalid one is kept aside under a new name (see keepAside), since
 * losing it must never stop the daemon and the next save must not overwrite it; whatever
 * `salvage` recovers from it (its valid entries) is used and saved in its place. With no file
 * (tests, a daemon started without FD_DATA_DIR) the document lives in memory only.
 */
export class JsonStore<T> {
  readonly #file: string | null;
  readonly #schema: z.ZodType<T>;
  readonly #empty: T;
  readonly #salvage: (json: unknown) => T;
  readonly #writer: JsonFileWriter | null;
  #memory: T;

  constructor(
    file: string | null,
    schema: z.ZodType<T>,
    empty: T,
    salvage: (json: unknown) => T = () => empty,
  ) {
    this.#file = file;
    this.#schema = schema;
    this.#empty = empty;
    this.#salvage = salvage;
    this.#memory = empty;
    this.#writer = file ? new JsonFileWriter(file) : null;
  }

  async get(): Promise<T> {
    if (!this.#file || !this.#writer) return this.#memory;
    await this.#writer.settled();
    let raw: string;
    try {
      raw = await readFile(this.#file, 'utf8');
    } catch {
      return this.#empty;
    }
    let json: unknown;
    try {
      json = JSON.parse(raw);
    } catch {
      await keepAside(this.#file, 'not valid JSON');
      return this.#empty;
    }
    const parsed = this.#schema.safeParse(json);
    if (parsed.success) return parsed.data;
    await keepAside(this.#file, 'it does not match its schema');
    const salvaged = this.#schema.safeParse(this.#salvage(json));
    if (!salvaged.success) return this.#empty;
    await this.#writer
      .write(salvaged.data)
      .catch((err) => console.error('daemon: saving the recovered file failed:', err));
    return salvaged.data;
  }

  put(value: T): Promise<void> {
    if (!this.#writer) {
      this.#memory = value;
      return Promise.resolve();
    }
    return this.#writer.write(value);
  }
}

const isRecord = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v);

/** Whatever is valid in an invalid layouts.json, checking each saved layout on its own. */
export function salvageLayouts(json: unknown): LayoutsState {
  const o = isRecord(json) ? json : {};
  const last = LayoutsState.shape.last.safeParse(o.last);
  const gitPanel = GitPanelState.safeParse(o.gitPanel);
  const names = new Set<string>();
  const saved: LayoutsState['saved'] = [];
  for (const entry of Array.isArray(o.saved) ? o.saved : []) {
    const one = LayoutsState.shape.saved.element.safeParse(entry);
    if (!one.success || names.has(one.data.name) || saved.length >= 50) continue;
    names.add(one.data.name);
    saved.push(one.data);
  }
  return {
    last: last.success ? last.data : null,
    ...(gitPanel.success ? { gitPanel: gitPanel.data } : {}),
    saved,
  };
}

/** Whatever is valid in an invalid launches.json, checking each saved launch on its own. */
export function salvageLaunches(json: unknown): LaunchesState {
  const list = isRecord(json) && Array.isArray(json.launches) ? json.launches : [];
  const names = new Set<string>();
  const launches: SavedLaunch[] = [];
  for (const entry of list) {
    const one = SavedLaunch.safeParse(entry);
    if (!one.success || launches.length >= 100) continue;
    const key = one.data.name.toLowerCase();
    if (names.has(key)) continue;
    names.add(key);
    launches.push(one.data);
  }
  return { launches };
}

/** layouts.json: the last board, saved layouts, and the git panel's state. */
export class LayoutStore extends JsonStore<LayoutsState> {
  constructor(file: string | null) {
    super(file, LayoutsState, { last: null, saved: [] }, salvageLayouts);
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
    super(file, LaunchesState, { launches: [] }, salvageLaunches);
  }
}
