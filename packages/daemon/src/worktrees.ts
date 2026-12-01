// Worktrees for launched flights (docs/SPEC.md, Launches). The daemon's only git writes: fixed
// `git worktree add` and `git worktree remove` argument arrays, never a shell string. Branch and
// base names are checked by the shared BranchName schema (never starting with -) and by git's own
// check-ref-format before use.
import { mkdir, stat } from 'node:fs/promises';
import path from 'node:path';
import { BranchName, type FlightWorktree, type WorktreeSpec } from '@fd/shared';
import { z } from 'zod';
import { GitError, type GitService, makeGitRunner, RequestError, type RunGit } from './git.js';
import { JsonStore } from './layouts.js';

/**
 * Like runGit, with a longer timeout (adding a worktree checks out a whole tree) and the index
 * lock allowed, since these commands write.
 */
export const runGitWrite: RunGit = makeGitRunner({
  timeout: 300_000,
  maxBuffer: 8 * 1024 * 1024,
  env: { GIT_TERMINAL_PROMPT: '0', LC_ALL: 'C' },
});

/** A flight name as one safe folder name: Windows-reserved characters and trailing dots go. */
export function folderName(name: string): string {
  const clean = name
    // biome-ignore lint/suspicious/noControlCharactersInRegex: control characters are not allowed in Windows file names
    .replace(/[<>:"/\\|?*\u0000-\u001f]/g, '-')
    .replace(/[. ]+$/, '')
    .trim();
  return /^(con|prn|aux|nul|com\d|lpt\d)$/i.test(clean) || clean === '' ? `${clean}-flight` : clean;
}

/**
 * Where a flight's worktree goes: <root>\<repo>\<flight>, with root defaulting to a .flights
 * folder beside the repo.
 */
export function worktreePath(repoRoot: string, flight: string, root?: string): string {
  const repo = path.basename(repoRoot);
  const base = root ?? path.join(path.dirname(repoRoot), '.flights');
  return path.join(base, repo, folderName(flight));
}

export interface ListedWorktree {
  path: string;
  /** The branch checked out (without refs/heads/), or null when detached. */
  branch: string | null;
}

export interface ListedLaunchWorktree extends ListedWorktree {
  /** The main worktree's folder. */
  repo: string;
}

/** Parses `git worktree list --porcelain`. Pure. */
export function parseWorktreeList(out: string): ListedWorktree[] {
  const list: ListedWorktree[] = [];
  for (const block of out.split(/\r?\n\r?\n/)) {
    const lines = block.split(/\r?\n/);
    const wt = lines.find((l) => l.startsWith('worktree '));
    if (!wt) continue;
    const branch = lines.find((l) => l.startsWith('branch '));
    list.push({
      path: path.normalize(wt.slice('worktree '.length)),
      branch: branch ? branch.slice('branch '.length).replace(/^refs\/heads\//, '') : null,
    });
  }
  return list;
}

function samePath(a: string, b: string): boolean {
  return repoKey(a) === repoKey(b);
}

/** Whether `p` is `folder` or inside it. */
export function insidePath(p: string, folder: string): boolean {
  const rel = path.relative(folder, p);
  return rel !== '..' && !rel.startsWith(`..${path.sep}`) && !path.isAbsolute(rel);
}

/**
 * Whether a worktree of `repo` sits where launches put them: <root>\<repo>\<name> for the chosen
 * root, or the default .flights folder beside the repo (worktrees made before a root was chosen).
 * Pure.
 */
export function inWorktreeFolder(worktree: string, repo: string, root?: string): boolean {
  const parent = path.dirname(worktree);
  return [root, undefined].some((r) => samePath(parent, path.dirname(worktreePath(repo, 'x', r))));
}

export class WorktreeService {
  readonly #git: GitService;
  readonly #run: RunGit;

  constructor(git: GitService, run: RunGit = runGitWrite) {
    this.#git = git;
    this.#run = run;
  }

  /**
   * The worktree for a flight named `flight` of the repo containing `repoPath`: reused if it is
   * already there on the same branch, otherwise created (and the branch too, from base, if it
   * does not exist). Resolves to the folder to start the flight in: the worktree, or the same
   * subfolder of it that `repoPath` is of the repo. `created` says whether this call made the
   * worktree, so a flight that then fails to start can remove it again.
   */
  async ensure(
    repoPath: string,
    flight: string,
    spec: WorktreeSpec,
    root?: string,
  ): Promise<{ cwd: string; worktree: FlightWorktree; created: boolean }> {
    const repo = await this.#git.root(repoPath);
    if (!repo) throw new GitError(`not in a git repo: ${repoPath}`);
    const sub = path.relative(repo, path.resolve(repoPath));
    const target = worktreePath(repo, flight, root);
    await this.#run(repo, ['check-ref-format', '--branch', spec.branch]).catch(() => {
      throw new GitError(`not a valid branch name: ${spec.branch}`);
    });

    const listed = parseWorktreeList(await this.#run(repo, ['worktree', 'list', '--porcelain']));
    const existing = listed.find((w) => samePath(w.path, target));
    if (existing) {
      if (existing.branch !== spec.branch) {
        throw new GitError(
          `${target} is already a worktree on ${existing.branch ?? 'a detached HEAD'}, not ${spec.branch}`,
        );
      }
    } else {
      if (await exists(target)) throw new RequestError(`folder already exists: ${target}`);
      await mkdir(path.dirname(target), { recursive: true });
      const hasBranch = await this.#run(repo, [
        'rev-parse',
        '--verify',
        '--quiet',
        `refs/heads/${spec.branch}`,
      ]).then(
        () => true,
        () => false,
      );
      await this.#run(
        repo,
        hasBranch
          ? ['worktree', 'add', target, spec.branch]
          : ['worktree', 'add', '-b', spec.branch, target, spec.base ?? 'HEAD'],
      );
    }
    // What the Git panel compares the branch against: the launch's base, or else the branch the
    // repo has checked out (what HEAD meant when the branch was made). None when detached.
    const base = spec.base ?? (await this.#currentBranch(repo));
    return {
      cwd: path.join(target, sub),
      worktree: { repo, path: target, branch: spec.branch, ...(base ? { base } : {}) },
      created: !existing,
    };
  }

  /** The branch checked out in `repo`, or undefined when detached or not a plain branch name. */
  async #currentBranch(repo: string): Promise<string | undefined> {
    const name = await this.#run(repo, ['rev-parse', '--abbrev-ref', 'HEAD']).then(
      (out) => out.trim(),
      () => '',
    );
    return name !== 'HEAD' && BranchName.safeParse(name).success ? name : undefined;
  }

  /**
   * The launch worktrees of the repos containing `folders` (see inWorktreeFolder), never a main
   * worktree. A folder that is not in a repo is skipped.
   */
  async list(folders: readonly string[], root?: string): Promise<ListedLaunchWorktree[]> {
    const found: ListedLaunchWorktree[] = [];
    const repos = new Set<string>();
    for (const folder of new Set(folders)) {
      const top = await this.#git.root(folder);
      if (!top) continue;
      const listed = await this.#run(top, ['worktree', 'list', '--porcelain']).then(
        parseWorktreeList,
        () => [],
      );
      const main = listed[0];
      const key = process.platform === 'win32' ? main?.path.toLowerCase() : main?.path;
      if (!main || !key || repos.has(key)) continue;
      repos.add(key);
      for (const w of listed.slice(1)) {
        if (inWorktreeFolder(w.path, main.path, root)) {
          found.push({ repo: main.path, path: w.path, branch: w.branch });
        }
      }
    }
    return found;
  }

  /** How many files in the worktree have uncommitted changes (untracked files included). */
  async changes(worktree: Pick<FlightWorktree, 'path'>): Promise<number> {
    const out = await this.#run(worktree.path, [
      'status',
      '--porcelain',
      '--untracked-files=normal',
    ]);
    return out.split(/\r?\n/).filter(Boolean).length;
  }

  /**
   * Remove the worktree folder. The branch stays, so its commits are never lost. `force` also
   * throws away uncommitted changes.
   */
  async remove(worktree: Pick<FlightWorktree, 'repo' | 'path'>, force: boolean): Promise<void> {
    const listed = parseWorktreeList(
      await this.#run(worktree.repo, ['worktree', 'list', '--porcelain']),
    );
    // Only a path git lists as a worktree of this repo (never the main worktree) is removed.
    const known = listed.slice(1).some((w) => samePath(w.path, worktree.path));
    if (!known) throw new GitError(`not a worktree of ${worktree.repo}: ${worktree.path}`);
    await this.#run(worktree.repo, [
      'worktree',
      'remove',
      ...(force ? ['--force'] : []),
      worktree.path,
    ]);
  }
}

const MAX_WORKTREE_REPOS = 200;
const WorktreeRepos = z.array(z.string().min(1)).max(MAX_WORKTREE_REPOS);

/**
 * worktree-repos.json: the repos the daemon made launch worktrees in, so Settings still lists
 * their worktrees once no live flight, resume offer, or saved launch points at the repo (an ad hoc
 * launch whose flight was closed). Updates are serialized, since each one reads and rewrites the
 * file.
 */
export class WorktreeRepoStore extends JsonStore<string[]> {
  #queue: Promise<unknown> = Promise.resolve();
  #seq = 0;
  readonly #added = new Map<string, number>();

  constructor(file: string | null) {
    super(file, WorktreeRepos, [], (json) =>
      Array.isArray(json)
        ? json
            .filter((r): r is string => typeof r === 'string' && r !== '')
            .slice(-MAX_WORKTREE_REPOS)
        : [],
    );
  }

  /** Remember a repo a launch worktree was made (or reused) in. */
  add(repo: string): Promise<void> {
    this.#added.set(repoKey(repo), ++this.#seq);
    return this.#update((repos) =>
      repos.some((r) => samePath(r, repo)) ? repos : [...repos, repo].slice(-MAX_WORKTREE_REPOS),
    );
  }

  /** A mark to take before listing worktrees, for `prune`. */
  mark(): number {
    return this.#seq;
  }

  /**
   * Forget the repos not in `keep` (gone, or with no launch worktrees left), except ones added
   * after `mark`, whose new worktree a listing that started earlier may not have seen.
   */
  prune(keep: readonly string[], mark: number): Promise<void> {
    return this.#update((repos) =>
      repos.filter(
        (r) => keep.some((k) => samePath(k, r)) || (this.#added.get(repoKey(r)) ?? 0) > mark,
      ),
    );
  }

  #update(change: (repos: string[]) => string[]): Promise<void> {
    const next = this.#queue.then(async () => {
      const repos = await this.get();
      const changed = change(repos);
      if (changed.length !== repos.length || changed.some((r, i) => r !== repos[i])) {
        await this.put(changed);
      }
    });
    this.#queue = next.catch(() => {});
    return next;
  }
}

function repoKey(repo: string): string {
  const norm = path.resolve(repo).replace(/[\\/]+$/, '');
  return process.platform === 'win32' ? norm.toLowerCase() : norm;
}

async function exists(p: string): Promise<boolean> {
  try {
    await stat(p);
    return true;
  } catch {
    return false;
  }
}
