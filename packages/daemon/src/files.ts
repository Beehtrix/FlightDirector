// The Files view (docs/SPEC.md, Files view): the flight's folder as a read-only tree. The root is
// the flight's repo, or its folder outside a repo. Every path is checked to stay inside that root
// after links are resolved, so a symlink or junction can never lead the panel elsewhere.

import { createHash } from 'node:crypto';
import type { Dirent } from 'node:fs';
import { readdir, readFile, realpath, stat, writeFile } from 'node:fs/promises';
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

function sha256(bytes: Buffer): string {
  return createHash('sha256').update(bytes).digest('hex');
}

function inside(rootReal: string, candidate: string): boolean {
  const rel = path.relative(rootReal, candidate);
  return rel === '' || (!rel.startsWith('..') && !path.isAbsolute(rel));
}

const byName = new Intl.Collator(undefined, { sensitivity: 'base', numeric: true });

/**
 * How long one repo's `git status` serves further listings. The Files view reloads every open
 * folder at once when the repo changes, so they share one status. It stays below GitWatch's
 * 500 ms debounce, so the next change always gets a fresh one.
 */
const STATUS_REUSE_MS = 250;

export class FileService {
  readonly #git: GitService;
  readonly #run: RunGit;
  readonly #now: () => number;
  /** Each repo root's latest status run, shared while in flight and for STATUS_REUSE_MS after. */
  readonly #statuses = new Map<string, { done: number | null; output: Promise<string> }>();

  constructor(git: GitService, run: RunGit = runGit, now: () => number = Date.now) {
    this.#git = git;
    this.#run = run;
    this.#now = now;
  }

  /** The repo's porcelain status, shared by listings that ask for it at about the same time. */
  #status(root: string): Promise<string> {
    const cached = this.#statuses.get(root);
    // A run still going is always shared, however slow; a finished one for STATUS_REUSE_MS.
    if (cached && (cached.done === null || this.#now() - cached.done < STATUS_REUSE_MS)) {
      return cached.output;
    }
    const entry: { done: number | null; output: Promise<string> } = {
      done: null,
      output: this.#run(root, ['status', '--porcelain=v2', '-z', '--untracked-files=normal']),
    };
    this.#statuses.set(root, entry);
    entry.output.then(
      () => {
        entry.done = this.#now();
      },
      () => {
        if (this.#statuses.get(root) === entry) this.#statuses.delete(root);
      },
    );
    return entry.output;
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
      const status = parseStatus(await this.#status(root));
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
    const bytes = await readFile(real);
    const text = toText(bytes);
    return 'text' in text ? { ...text, hash: sha256(bytes) } : text;
  }

  /**
   * Save an edited text file under the root. Only an existing file, never inside .git, never
   * binary or over the size the Files view shows. Refused with { conflict: true } if the file's
   * bytes no longer match `baseHash` (someone, usually Claude, changed it since it was opened).
   */
  async write(
    cwd: string,
    rel: string,
    text: string,
    baseHash: string,
  ): Promise<{ hash: string } | { conflict: true }> {
    checkRelative(rel);
    if (rel.split(/[\\/]/).some((part) => part.toLowerCase() === '.git')) {
      throw new GitError(`cannot write inside .git: ${rel}`);
    }
    if (text.includes('\0')) throw new GitError('cannot save binary content');
    const bytes = Buffer.from(text, 'utf8');
    if (bytes.length > MAX_DIFF_BYTES) throw new GitError('file too large to save (over 2 MB)');
    const { root } = await this.#root(cwd);
    const real = await this.#resolve(root, rel);
    // The same check on the real path, so a link cannot lead a save into .git either.
    const inRepo = path.relative(await realpath(root), real);
    if (inRepo.split(path.sep).some((part) => part.toLowerCase() === '.git')) {
      throw new GitError(`cannot write inside .git: ${rel}`);
    }
    const info = await stat(real);
    if (!info.isFile()) throw new GitError(`not a file: ${rel}`);
    if (sha256(await readFile(real)) !== baseHash) return { conflict: true };
    await writeFile(real, bytes);
    this.#statuses.delete(root);
    return { hash: sha256(bytes) };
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
