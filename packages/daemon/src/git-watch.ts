// Tells the UI when a flight's repo changed, so the git panel refreshes (docs/SPEC.md, Git
// panel). Uses Node's recursive fs.watch: on Windows it is the OS change feed, with no scan of
// the tree up front, which matters for big repos.
import { watch as fsWatch } from 'node:fs';
import path from 'node:path';
import type { FlightRegistry } from './flights.js';
import { insidePath } from './worktrees.js';

export interface WatcherLike {
  close(): void;
  on(event: 'error', listener: (err: Error) => void): unknown;
}

export type WatchFn = (
  dir: string,
  listener: (event: string, filename: string | null) => void,
) => WatcherLike;

const defaultWatch: WatchFn = (dir, listener) =>
  fsWatch(dir, { recursive: true, persistent: false }, (event, filename) =>
    listener(event, filename === null ? null : filename.toString()),
  );

const DEBOUNCE_MS = 500;
/**
 * The longest a refresh is put off while changes keep coming. Without it a repo that never goes
 * quiet for DEBOUNCE_MS (a dev server writing a log, a long build) would never refresh.
 */
const MAX_WAIT_MS = 2000;

// Folders whose changes never matter to the panel: git's object store and logs, dependencies,
// and common build output.
const IGNORED_DIRS = new Set([
  'node_modules',
  'dist',
  'out',
  'build',
  'target',
  'obj',
  'coverage',
  '.next',
  '.turbo',
  '.gradle',
  '.venv',
  '__pycache__',
]);
const IGNORED_GIT = new Set(['objects', 'logs', 'lfs']);

/** Whether a change at this repo-relative path can be ignored. */
export function isIgnored(rel: string): boolean {
  const parts = rel.split(/[\\/]/);
  if (parts[0] === '.git') return IGNORED_GIT.has(parts[1] ?? '');
  return parts.some((p) => IGNORED_DIRS.has(p));
}

interface Repo {
  watcher: WatcherLike | null;
  flights: Set<string>;
  timer: ReturnType<typeof setTimeout> | null;
  /** When the first change of the refresh now waiting arrived. */
  since: number;
}

export class GitWatch {
  readonly #root: (cwd: string) => Promise<string | null>;
  readonly #announce: (flightId: string) => void;
  readonly #watch: WatchFn;
  readonly #repos = new Map<string, Repo>();
  readonly #flightRoot = new Map<string, string>();
  // Flights whose repo root is being looked up, so repeated calls start one lookup.
  readonly #pending = new Set<string>();
  // Flights whose folder is in no repo; looked up once, not on every flight change.
  readonly #noRepo = new Set<string>();
  // Folders whose changes never matter to a flight's panel, wherever they sit in a repo (one
  // that holds the home folder, for example): the app's own data and Claude Code's session files,
  // which change on every status change and every message.
  readonly #skip: readonly string[];

  constructor(
    root: (cwd: string) => Promise<string | null>,
    announce: (flightId: string) => void,
    watch: WatchFn = defaultWatch,
    skip: readonly string[] = [],
  ) {
    this.#root = root;
    this.#announce = announce;
    this.#watch = watch;
    this.#skip = skip;
  }

  #skipped(root: string, rel: string): boolean {
    if (isIgnored(rel)) return true;
    const full = path.join(root, rel);
    return this.#skip.some((dir) => insidePath(full, dir));
  }

  /** Start watching a flight's repo. Folders outside any repo are not watched. */
  async track(flightId: string, cwd: string): Promise<void> {
    if (
      this.#flightRoot.has(flightId) ||
      this.#pending.has(flightId) ||
      this.#noRepo.has(flightId)
    ) {
      return;
    }
    this.#pending.add(flightId);
    let root: string | null;
    try {
      root = await this.#root(cwd);
    } finally {
      this.#pending.delete(flightId);
    }
    if (!root) {
      this.#noRepo.add(flightId);
      return;
    }
    this.#flightRoot.set(flightId, root);
    let repo = this.#repos.get(root);
    if (!repo) {
      repo = { watcher: null, flights: new Set(), timer: null, since: 0 };
      this.#repos.set(root, repo);
      const current = repo;
      try {
        current.watcher = this.#watch(root, (_event, filename) => {
          if (filename !== null && this.#skipped(root, filename)) return;
          const now = Date.now();
          if (current.timer) {
            // Put off long enough: let the refresh that is waiting go ahead.
            if (now - current.since >= MAX_WAIT_MS) return;
            clearTimeout(current.timer);
          } else {
            current.since = now;
          }
          current.timer = setTimeout(() => {
            current.timer = null;
            for (const id of current.flights) this.#announce(id);
          }, DEBOUNCE_MS);
        });
        // A deleted or unreadable folder ends the watch; Stop hooks still refresh the panel.
        current.watcher.on('error', () => this.#closeRepo(root));
      } catch {
        // Cannot watch this folder; Stop hooks still refresh the panel.
      }
    }
    repo.flights.add(flightId);
  }

  /** Stop watching for a flight; the repo's watcher closes with its last flight. */
  untrack(flightId: string): void {
    this.#noRepo.delete(flightId);
    const root = this.#flightRoot.get(flightId);
    if (!root) return;
    this.#flightRoot.delete(flightId);
    const repo = this.#repos.get(root);
    repo?.flights.delete(flightId);
    if (repo && repo.flights.size === 0) this.#closeRepo(root);
  }

  /** Refresh one flight's panel now, for example when Claude finishes a turn (Stop). */
  poke(flightId: string): void {
    this.#announce(flightId);
  }

  #closeRepo(root: string): void {
    const repo = this.#repos.get(root);
    if (!repo) return;
    if (repo.timer) clearTimeout(repo.timer);
    repo.watcher?.close();
    repo.watcher = null;
    if (repo.flights.size === 0) this.#repos.delete(root);
  }
}

/**
 * Keeps a GitWatch in step with the flights: it watches each running flight's repo, stops when the
 * flight exits, and refreshes a flight's panel whenever Claude finishes a turn (a Stop hook).
 */
export function wireGitWatch(
  registry: Pick<FlightRegistry, 'list' | 'onChange' | 'onHook'>,
  gitWatch: Pick<GitWatch, 'track' | 'untrack' | 'poke'>,
): void {
  registry.onChange(() => {
    for (const f of registry.list()) {
      if (f.exit) gitWatch.untrack(f.id);
      else void gitWatch.track(f.id, f.cwd);
    }
  });
  registry.onHook((flightId, payload) => {
    if (payload.hook_event_name === 'Stop') gitWatch.poke(flightId);
  });
}
