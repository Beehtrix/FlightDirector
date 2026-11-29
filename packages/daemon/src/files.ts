// The Files view (docs/SPEC.md, Files view): the flight's folder as a read-only tree. The root is
// the flight's repo, or its folder outside a repo. Every path is checked to stay inside that root
// after links are resolved, so a symlink or junction can never lead the panel elsewhere.
import type { Dirent } from 'node:fs';
import { readdir, readFile, realpath, stat } from 'node:fs/promises';
import path from 'node:path';
import type { ChangeKind, DirEntry, DirListing, FileChange, FileText } from '@fd/shared';
import {
  checkRelative,
  GitError,
  type GitService,
  MAX_DIFF_BYTES,
  type RunGit,
  runGit,
  toText,
} from './git.js';
import { parseStatus } from './git-parse.js';

/** Which status a folder shows when it holds several kinds of change: the most serious. */
const RANK: Record<ChangeKind, number> = {
  conflicted: 6,
  deleted: 5,
  modified: 4,
  renamed: 4,
  copied: 4,
  typechange: 4,
  added: 3,
  untracked: 2,
};

/**
 * The git status of each entry in folder `dir` (repo-relative, '' for the root), keyed by entry
 * name: a file's own status, or for a folder the most serious change inside it. If `dir` lies
 * inside an untracked folder (git lists that folder as one entry ending in "/"), the key "*"
 * means every entry is untracked. Pure.
 */
export function decorate(dir: string, changes: readonly FileChange[]): Map<string, ChangeKind> {
  const out = new Map<string, ChangeKind>();
  const prefix = dir === '' ? '' : `${dir}/`;
  const put = (name: string, kind: ChangeKind) => {
    const old = out.get(name);
    if (!old || RANK[kind] > RANK[old]) out.set(name, kind);
  };
  for (const change of changes) {
    const p = change.path;
    if (p.endsWith('/') && prefix.startsWith(p)) {
      put('*', change.kind);
      continue;
    }
    if (!p.startsWith(prefix)) continue;
    const rest = p.slice(prefix.length);
    const slash = rest.indexOf('/');
    put(slash < 0 ? rest : rest.slice(0, slash), change.kind);
  }
  return out;
}

function inside(rootReal: string, candidate: string): boolean {
  const rel = path.relative(rootReal, candidate);
  return rel === '' || (!rel.startsWith('..') && !path.isAbsolute(rel));
}

const byName = new Intl.Collator(undefined, { sensitivity: 'base', numeric: true });

export class FileService {
  readonly #git: GitService;
  readonly #run: RunGit;

  constructor(git: GitService, run: RunGit = runGit) {
    this.#git = git;
    this.#run = run;
  }

  /** The tree's root and whether it is a git repo. */
  async #root(cwd: string): Promise<{ root: string; repo: boolean }> {
    const repoRoot = await this.#git.root(cwd);
    return repoRoot ? { root: repoRoot, repo: true } : { root: path.resolve(cwd), repo: false };
  }

  /** The real path of `rel` under the root, or a GitError if it is outside or missing. */
  async #resolve(root: string, rel: string): Promise<string> {
    if (rel !== '') checkRelative(rel);
    const rootReal = await realpath(root);
    let real: string;
    try {
      real = await realpath(path.resolve(root, rel));
    } catch {
      throw new GitError(`not found: ${rel}`);
    }
    if (!inside(rootReal, real)) throw new GitError(`outside the folder: ${rel}`);
    return real;
  }

  /** One folder of the flight's root, folders first, each entry with its git colors. */
  async list(cwd: string, rel: string): Promise<DirListing> {
    const { root, repo } = await this.#root(cwd);
    const dir = await this.#resolve(root, rel);
    const rootReal = await realpath(root);
    let dirents: Dirent[];
    try {
      dirents = await readdir(dir, { withFileTypes: true });
    } catch {
      throw new GitError(`not a folder: ${rel}`);
    }

    const entries: DirEntry[] = [];
    for (const d of dirents) {
      if (d.name === '.git') continue;
      const full = path.join(dir, d.name);
      let kind: DirEntry['kind'] = d.isDirectory() ? 'dir' : 'file';
      if (d.isSymbolicLink()) {
        try {
          const target = await realpath(full);
          kind = !inside(rootReal, target)
            ? 'outside'
            : (await stat(target)).isDirectory()
              ? 'dir'
              : 'file';
        } catch {
          kind = 'outside'; // a broken link
        }
      }
      const entryPath = rel === '' ? d.name : `${rel}/${d.name}`;
      entries.push({ name: d.name, path: entryPath, kind, ignored: false, status: null });
    }

    if (repo) {
      const ignored = await this.#ignored(root, rel, entries);
      const status = parseStatus(
        await this.#run(root, ['status', '--porcelain=v2', '-z', '--untracked-files=normal']),
      );
      const colors = decorate(rel, [...status.staged, ...status.unstaged]);
      for (const e of entries) {
        e.ignored = ignored.has(e.path);
        if (!e.ignored) e.status = colors.get(e.name) ?? colors.get('*') ?? null;
      }
    }

    entries.sort(
      (a, b) =>
        Number(a.kind === 'file') - Number(b.kind === 'file') || byName.compare(a.name, b.name),
    );
    return { root, path: rel, entries };
  }

  /** Read one file under the root as text, or say it is binary or too large to show. */
  async read(cwd: string, rel: string): Promise<FileText> {
    checkRelative(rel);
    const { root } = await this.#root(cwd);
    const real = await this.#resolve(root, rel);
    const info = await stat(real);
    if (!info.isFile()) throw new GitError(`not a file: ${rel}`);
    if (info.size > MAX_DIFF_BYTES) return { tooLarge: true };
    return toText(await readFile(real));
  }

  /**
   * Entries matched by .gitignore. Inside an ignored folder everything is ignored, so that case
   * needs one check, not one per entry. Paths go to git as arguments in chunks, folders with a
   * trailing slash so folder-only patterns (node_modules/) match.
   */
  async #ignored(root: string, rel: string, entries: DirEntry[]): Promise<Set<string>> {
    const check = async (paths: string[]): Promise<string[]> => {
      try {
        // -z needs --stdin, which runGit does not feed, so one path per line; quotepath off keeps
        // non-ASCII names as they are, so they match the names we asked about.
        return (await this.#run(root, ['-c', 'core.quotepath=off', 'check-ignore', '--', ...paths]))
          .split(/\r?\n/)
          .filter(Boolean);
      } catch {
        return []; // exit 1: nothing ignored
      }
    };
    if (rel !== '' && (await check([`${rel}/`])).length > 0) {
      return new Set(entries.map((e) => e.path));
    }
    const out = new Set<string>();
    const asked = entries.map((e) => (e.kind === 'dir' ? `${e.path}/` : e.path));
    for (let i = 0; i < asked.length; i += 200) {
      for (const p of await check(asked.slice(i, i + 200))) out.add(p.replace(/\/$/, ''));
    }
    return out;
  }
}
