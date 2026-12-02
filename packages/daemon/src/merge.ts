// The constellation merge queue (docs/SPEC.md, Constellation, step 5): merges a finished member's
// branch into the constellation's landing branch, one at a time, only when the user asks. It never
// checks anything out and never touches a working tree or index: the merge is computed with
// `git merge-tree`, recorded with `git commit-tree`, and the landing branch is moved with
// `git update-ref` only if it still points where it did. Nothing is pushed. These and the
// launch worktree commands are the daemon's only git writes.
import { execFile } from 'node:child_process';
import { BranchName, capFiles } from '@fd/shared';
import { GitError, NO_REPO_HOOKS } from './git.js';

/** A git run's exit code and output; never rejects on a non-zero exit. */
export type GitExec = (
  cwd: string,
  args: string[],
) => Promise<{ code: number; stdout: string; stderr: string }>;

export const execGit: GitExec = (cwd, args) =>
  new Promise((resolve, reject) => {
    execFile(
      'git',
      args,
      {
        cwd,
        env: { ...process.env, ...NO_REPO_HOOKS, GIT_TERMINAL_PROMPT: '0', LC_ALL: 'C' },
        encoding: 'utf8',
        maxBuffer: 8 * 1024 * 1024,
        timeout: 30_000,
        windowsHide: true,
      },
      (err, stdout, stderr) => {
        if (!err) resolve({ code: 0, stdout, stderr });
        else if (typeof err.code === 'number') resolve({ code: err.code, stdout, stderr });
        else reject(new GitError(String(stderr).trim() || err.message));
      },
    );
  });

const ZERO = '0000000000000000000000000000000000000000';

export interface MergeTarget {
  repo: string;
  /** The branch the landing branch starts from when it does not exist yet. */
  base: string;
  landing: string;
  /** The member's branch, and its name for the commit message. */
  branch: string;
  member: string;
}

export interface MergePreview {
  landing: string;
  /** False until the first merge creates the landing branch from the base. */
  landingExists: boolean;
  /** Commits on the member's branch not yet in the landing branch (or the base). */
  commits: number;
  /** Files the merge would conflict on; empty means it merges cleanly. */
  conflicts: string[];
}

export type MergeResult =
  | { merged: true; landing: string; commit: string }
  | { merged: false; landing: string; conflicts: string[]; reason: string };

/** Each name must be a branch the daemon would accept anywhere else. */
function checkNames(t: MergeTarget): void {
  for (const name of [t.base, t.landing, t.branch]) {
    if (!BranchName.safeParse(name).success) throw new GitError(`not a valid branch name: ${name}`);
  }
}

export class MergeService {
  readonly #git: GitExec;
  /** One merge at a time per repo, so two approvals never race for the landing branch. */
  readonly #queues = new Map<string, Promise<unknown>>();

  constructor(git: GitExec = execGit) {
    this.#git = git;
  }

  async #ok(cwd: string, args: string[]): Promise<string> {
    const r = await this.#git(cwd, args);
    if (r.code !== 0) throw new GitError(r.stderr.trim() || `git ${args[0]} failed`);
    return r.stdout.trim();
  }

  async #commit(repo: string, ref: string): Promise<string | null> {
    const r = await this.#git(repo, ['rev-parse', '--verify', '--quiet', `${ref}^{commit}`]);
    return r.code === 0 ? r.stdout.trim() : null;
  }

  /** Where the landing branch is now, or the base when it does not exist yet. */
  async #start(t: MergeTarget): Promise<{ tip: string | null; start: string; member: string }> {
    checkNames(t);
    const tip = await this.#commit(t.repo, `refs/heads/${t.landing}`);
    const start = tip ?? (await this.#commit(t.repo, t.base));
    if (!start) throw new GitError(`the base branch ${t.base} was not found`);
    const member = await this.#commit(t.repo, `refs/heads/${t.branch}`);
    if (!member) throw new GitError(`the branch ${t.branch} was not found`);
    return { tip, start, member };
  }

  /** What merging would do, without changing anything. */
  async preview(t: MergeTarget): Promise<MergePreview> {
    const { tip, start, member } = await this.#start(t);
    const count = await this.#ok(t.repo, ['rev-list', '--count', `${start}..${member}`]);
    const tree = await this.#mergeTree(t.repo, start, member);
    return {
      landing: t.landing,
      landingExists: tip !== null,
      commits: Number(count) || 0,
      conflicts: tree.conflicts,
    };
  }

  async #mergeTree(
    repo: string,
    a: string,
    b: string,
  ): Promise<{ tree: string; conflicts: string[] }> {
    const r = await this.#git(repo, [
      'merge-tree',
      '--write-tree',
      '--name-only',
      '--no-messages',
      '-z',
      a,
      b,
    ]);
    if (r.code !== 0 && r.code !== 1) {
      throw new GitError(r.stderr.trim() || 'git merge-tree failed');
    }
    const [tree = '', ...files] = r.stdout.split('\0');
    return { tree, conflicts: r.code === 1 ? capFiles([...new Set(files.filter(Boolean))]) : [] };
  }

  /**
   * Merge the member's branch into the landing branch (created from the base on first use). A
   * conflict, or a member with nothing new, merges nothing and says why.
   */
  merge(t: MergeTarget): Promise<MergeResult> {
    const previous = this.#queues.get(t.repo) ?? Promise.resolve();
    const run = previous.catch(() => {}).then(() => this.#merge(t));
    this.#queues.set(t.repo, run);
    const done = () => {
      if (this.#queues.get(t.repo) === run) this.#queues.delete(t.repo);
    };
    run.then(done, done);
    return run;
  }

  async #merge(t: MergeTarget): Promise<MergeResult> {
    const { tip, start, member } = await this.#start(t);
    const ancestor = await this.#git(t.repo, ['merge-base', '--is-ancestor', member, start]);
    if (ancestor.code !== 0 && ancestor.code !== 1) {
      throw new GitError(ancestor.stderr.trim() || 'git merge-base failed');
    }
    if (ancestor.code === 0) {
      return {
        merged: false,
        landing: t.landing,
        conflicts: [],
        reason: `${t.branch} has nothing that is not already in ${tip ? t.landing : t.base}.`,
      };
    }
    // Moving a branch someone has checked out would leave that checkout showing the merge
    // backwards, so a landing branch checked out anywhere is left alone.
    const worktrees = await this.#ok(t.repo, ['worktree', 'list', '--porcelain']);
    if (worktrees.split('\n').includes(`branch refs/heads/${t.landing}`)) {
      return {
        merged: false,
        landing: t.landing,
        conflicts: [],
        reason: `${t.landing} is checked out in a worktree; switch it to another branch first.`,
      };
    }
    const { tree, conflicts } = await this.#mergeTree(t.repo, start, member);
    if (conflicts.length > 0) {
      return {
        merged: false,
        landing: t.landing,
        conflicts,
        reason: `${t.branch} conflicts with ${tip ? t.landing : t.base}; nothing was merged.`,
      };
    }
    const commit = await this.#ok(t.repo, [
      'commit-tree',
      // A signing key that asks for a passphrase would wait until the timeout.
      '--no-gpg-sign',
      tree,
      '-p',
      start,
      '-p',
      member,
      '-m',
      `Merge ${t.member} (${t.branch}) into ${t.landing}`,
    ]);
    // Moves the landing branch only if it is still where it was (or still missing), so a change
    // made meanwhile by anyone else is never overwritten.
    await this.#ok(t.repo, ['update-ref', `refs/heads/${t.landing}`, commit, tip ?? ZERO]);
    return { merged: true, landing: t.landing, commit };
  }
}
