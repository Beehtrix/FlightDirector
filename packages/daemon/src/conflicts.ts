// Conflict prediction for constellations (docs/SPEC.md, Constellation, step 3): which files would
// conflict if two members' branches, or a member's branch and the base, were merged today. Uses
// `git merge-tree --write-tree`, which touches no ref, index, or working tree.
import { execFile } from 'node:child_process';
import type { FlightConflict, FlightInfo, HookPayload } from '@fd/shared';
import { GitError, NO_REPO_HOOKS, type RunGit } from './git.js';

/** The files a merge would conflict on: none means it merges cleanly. */
export type MergeTree = (repo: string, a: string, b: string) => Promise<string[]>;

/**
 * `git merge-tree --write-tree --name-only --no-messages -z` output as the conflicted files: the
 * merged tree's id, then each conflicted path, all NUL-terminated.
 */
export function parseMergeTree(stdout: string): string[] {
  return [...new Set(stdout.split('\0').slice(1).filter(Boolean))];
}

/** Runs merge-tree for real. Exit 0 is a clean merge, 1 a conflict; anything else is an error. */
export const runMergeTree: MergeTree = (repo, a, b) =>
  new Promise((resolve, reject) => {
    execFile(
      'git',
      ['merge-tree', '--write-tree', '--name-only', '--no-messages', '-z', a, b],
      {
        cwd: repo,
        env: {
          ...process.env,
          ...NO_REPO_HOOKS,
          GIT_OPTIONAL_LOCKS: '0',
          GIT_TERMINAL_PROMPT: '0',
          LC_ALL: 'C',
        },
        encoding: 'utf8',
        maxBuffer: 8 * 1024 * 1024,
        timeout: 15_000,
        windowsHide: true,
      },
      (err, stdout, stderr) => {
        if (!err) resolve([]);
        else if (err.code === 1) resolve(parseMergeTree(stdout));
        else reject(new GitError(String(stderr).trim() || err.message));
      },
    );
  });

/** Resolves a branch to its commit id, or null if it does not exist. */
export type RevParse = (repo: string, ref: string) => Promise<string | null>;

/** A constellation member that can be compared: it has a worktree branch. */
interface Member {
  id: string;
  repo: string;
  branch: string;
  base: string | undefined;
}

function members(flights: readonly FlightInfo[], constellationId: string): Member[] {
  return flights.flatMap((f) =>
    f.constellation?.id === constellationId && f.worktree && !f.worktreeRemoved
      ? [{ id: f.id, repo: f.worktree.repo, branch: f.worktree.branch, base: f.worktree.base }]
      : [],
  );
}

/**
 * Predicts conflicts for each constellation after a member stops, debounced per constellation.
 * Each pair's result is kept by the two commit ids, so merge-tree runs again only for a pair
 * where a branch moved; when no branch moved, nothing runs.
 */
export class ConflictWatch {
  readonly #flights: () => readonly FlightInfo[];
  readonly #publish: (flightId: string, conflicts: FlightConflict[]) => void;
  readonly #mergeTree: MergeTree;
  readonly #revParse: RevParse;
  readonly #delay: number;
  readonly #timers = new Map<string, ReturnType<typeof setTimeout>>();
  /** `<commit a> <commit b>` to the files they conflict on. */
  readonly #pairs = new Map<string, string[]>();
  /** Runs in progress, so a check that ends after a newer one started does not publish. */
  readonly #running = new Map<string, Promise<void>>();

  constructor(options: {
    flights: () => readonly FlightInfo[];
    publish: (flightId: string, conflicts: FlightConflict[]) => void;
    mergeTree?: MergeTree;
    revParse: RevParse;
    delayMs?: number;
  }) {
    this.#flights = options.flights;
    this.#publish = options.publish;
    this.#mergeTree = options.mergeTree ?? runMergeTree;
    this.#revParse = options.revParse;
    this.#delay = options.delayMs ?? 2000;
  }

  /** Check this constellation again shortly; repeated calls within the delay make one check. */
  schedule(constellationId: string): void {
    clearTimeout(this.#timers.get(constellationId));
    this.#timers.set(
      constellationId,
      setTimeout(() => {
        this.#timers.delete(constellationId);
        void this.check(constellationId);
      }, this.#delay),
    );
  }

  /** Compare every pair of members, and each member with the base, then publish the results. */
  check(constellationId: string): Promise<void> {
    const previous = this.#running.get(constellationId) ?? Promise.resolve();
    const run = previous.then(() => this.#check(constellationId));
    this.#running.set(constellationId, run);
    const done = () => {
      if (this.#running.get(constellationId) === run) this.#running.delete(constellationId);
    };
    run.then(done, done);
    return run;
  }

  async #check(constellationId: string): Promise<void> {
    const list = members(this.#flights(), constellationId);
    if (list.length === 0) return;
    const repo = list[0]?.repo as string;
    const commits = new Map<string, string | null>();
    const commit = async (ref: string) => {
      if (!commits.has(ref)) commits.set(ref, await this.#revParse(repo, ref).catch(() => null));
      return commits.get(ref) ?? null;
    };
    const found = new Map<string, FlightConflict[]>(list.map((m) => [m.id, []]));
    const compare = async (a: string, b: string): Promise<string[]> => {
      const [ca, cb] = [await commit(a), await commit(b)];
      // A branch with no commits of its own yet has nothing to conflict with.
      if (!ca || !cb || ca === cb) return [];
      const key = [ca, cb].sort().join(' ');
      let files = this.#pairs.get(key);
      if (!files) {
        try {
          files = await this.#mergeTree(repo, ca, cb);
        } catch (err) {
          console.error(`daemon: conflict check failed for ${a} and ${b}:`, err);
          return [];
        }
        if (this.#pairs.size >= MAX_PAIRS) this.#pairs.clear();
        this.#pairs.set(key, files);
      }
      return files;
    };
    // One merge-tree at a time per constellation keeps a large one from crowding out git.
    for (const [i, m] of list.entries()) {
      for (const other of list.slice(i + 1)) {
        if (m.repo !== other.repo) continue;
        const files = await compare(m.branch, other.branch);
        if (files.length === 0) continue;
        found.get(m.id)?.push({ with: other.id, files });
        found.get(other.id)?.push({ with: m.id, files });
      }
      if (m.base) {
        const files = await compare(m.branch, m.base);
        if (files.length > 0) found.get(m.id)?.push({ with: null, files });
      }
    }
    for (const [id, conflicts] of found) this.#publish(id, conflicts);
  }

  /** Stop pending checks (daemon shutdown). */
  dispose(): void {
    for (const t of this.#timers.values()) clearTimeout(t);
    this.#timers.clear();
  }
}

/** Kept pair results before the cache starts over; a few constellations stay well under it. */
const MAX_PAIRS = 2000;

/** A rev-parse through the daemon's read-only git runner. */
export function revParseWith(run: RunGit): RevParse {
  return async (repo, ref) => {
    try {
      return (await run(repo, ['rev-parse', '--verify', '--quiet', `${ref}^{commit}`])).trim();
    } catch {
      return null;
    }
  };
}

/** Check a member's constellation whenever it finishes a turn (its commits may have moved). */
export function wireConflictWatch(
  registry: {
    onHook(listener: (flightId: string, payload: HookPayload) => void): void;
    list(): FlightInfo[];
  },
  watch: ConflictWatch,
): void {
  registry.onHook((flightId, payload) => {
    if (payload.hook_event_name !== 'Stop') return;
    const c = registry.list().find((f) => f.id === flightId)?.constellation;
    if (c) watch.schedule(c.id);
  });
}
