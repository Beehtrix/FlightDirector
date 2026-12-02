// The Files view (docs/SPEC.md, Files view): the flight's folder as a tree, plus the editor's reads
// and saves, the daemon's only file writes. The root is the flight's repo, or its folder outside a
// repo. Every path is checked to stay inside that root after links are resolved, so a symlink or
// junction can never lead the panel elsewhere.

import { isUtf8 } from 'node:buffer';
import { createHash } from 'node:crypto';
import type { Dirent } from 'node:fs';
import { readdir, readFile, realpath, stat, writeFile } from 'node:fs/promises';
import path from 'node:path';
import type { ChangeKind, DirEntry, DirListing, FileChange, FileNames, FileRead } from '@fd/shared';
import {
  checkRelative,
  type GitService,
  inside,
  MAX_DIFF_BYTES,
  RequestError,
  type RunGit,
  resolveInside,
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

/**
 * A file system step of a request, failing as a refused request with Node's message (a file
 * removed meanwhile, or locked by another program), not as a server error.
 */
async function refused<T>(step: Promise<T>): Promise<T> {
  try {
    return await step;
  } catch (err) {
    throw new RequestError(err instanceof Error ? err.message : String(err));
  }
}

function sha256(bytes: Buffer): string {
  return createHash('sha256').update(bytes).digest('hex');
}

const byName = new Intl.Collator(undefined, { sensitivity: 'base', numeric: true });

/**
 * How long after it starts one repo's `git status` serves further listings. The Files view reloads
 * every open folder at once when the repo changes, so they share one status. It stays below
 * GitWatch's 500 ms debounce, so the refresh for the next change never joins a run that started
 * before that change, however long the run takes.
 */
const STATUS_REUSE_MS = 250;

/**
 * How long a flight folder's tree root is reused. The Files view lists every open folder on each
 * repo change, and the root only changes when a repo is created or removed around the folder.
 */
const ROOT_REUSE_MS = 5000;

/**
 * A file's hash is trusted from its size and modified time only once that time is this old, so a
 * second write within the file system's timestamp resolution (2 s on FAT) is never missed.
 */
const SETTLED_MS = 2000;

/** At most this many files' hashes are remembered. */
const MAX_HASHES = 256;

/** The most paths "Go to file" is sent. */
export const MAX_FILE_NAMES = 20_000;

/** The most folders a walk outside a repo reads, so a huge tree cannot keep it busy. */
const MAX_WALK_DIRS = 5_000;

/** Folders a walk outside a repo never enters. */
const SKIPPED_DIRS = new Set(['.git', 'node_modules']);

/**
 * Files under `root` (root-relative, forward slashes), folder by folder, for a folder outside any
 * repo. Never enters .git or node_modules, never follows links, and stops after `limit` files or
 * MAX_WALK_DIRS folders. A folder that cannot be read is skipped.
 */
export async function walkFiles(root: string, limit: number): Promise<string[]> {
  const out: string[] = [];
  const queue = [''];
  for (let read = 0; queue.length > 0 && read < MAX_WALK_DIRS; read++) {
    const rel = queue.shift() as string;
    let dirents: Dirent[];
    try {
      dirents = await readdir(path.join(root, rel), { withFileTypes: true });
    } catch {
      continue;
    }
    dirents.sort((a, b) => byName.compare(a.name, b.name));
    for (const d of dirents) {
      const p = rel === '' ? d.name : `${rel}/${d.name}`;
      if (d.isDirectory()) {
        if (!SKIPPED_DIRS.has(d.name.toLowerCase())) queue.push(p);
      } else if (d.isFile()) {
        out.push(p);
        if (out.length >= limit) return out;
      }
    }
  }
  return out;
}

export class FileService {
  readonly #git: GitService;
  readonly #run: RunGit;
  readonly #now: () => number;
  /** Each repo root's latest status run, shared for STATUS_REUSE_MS after it started. */
  readonly #statuses = new Map<string, { started: number; output: Promise<string> }>();
  /** Each flight folder's tree root, reused for ROOT_REUSE_MS after it was asked for. */
  readonly #roots = new Map<
    string,
    { at: number; root: Promise<{ root: string; repo: boolean }> }
  >();
  /** The hash of each file read lately, by real path, with the size and time it had then. */
  readonly #hashes = new Map<string, { size: number; mtimeMs: number; hash: string }>();

  constructor(git: GitService, run: RunGit = runGit, now: () => number = Date.now) {
    this.#git = git;
    this.#run = run;
    this.#now = now;
  }

  /** The repo's porcelain status, shared by listings that ask for it at about the same time. */
  #status(root: string): Promise<string> {
    const now = this.#now();
    const cached = this.#statuses.get(root);
    // Shared by its start time, not its end: a slow run that started before a change must not
    // answer the refresh for that change.
    if (cached && now - cached.started < STATUS_REUSE_MS) return cached.output;
    const entry = {
      started: now,
      output: this.#run(root, ['status', '--porcelain=v2', '-z', '--untracked-files=normal']),
    };
    this.#statuses.set(root, entry);
    entry.output.catch(() => {
      if (this.#statuses.get(root) === entry) this.#statuses.delete(root);
    });
    return entry.output;
  }

  /** The tree's root and whether it is a git repo. */
  #root(cwd: string): Promise<{ root: string; repo: boolean }> {
    const now = this.#now();
    const cached = this.#roots.get(cwd);
    if (cached && now - cached.at < ROOT_REUSE_MS) return cached.root;
    const entry = {
      at: now,
      root: this.#git
        .root(cwd)
        .then((repoRoot) =>
          repoRoot ? { root: repoRoot, repo: true } : { root: path.resolve(cwd), repo: false },
        ),
    };
    this.#roots.set(cwd, entry);
    entry.root.catch(() => {
      if (this.#roots.get(cwd) === entry) this.#roots.delete(cwd);
    });
    return entry.root;
  }

  /** The real path of `rel` under the root, or a RequestError if it is outside or missing. */
  async #resolve(root: string, rel: string): Promise<string> {
    if (rel !== '') checkRelative(rel);
    const real = await resolveInside(root, rel);
    if (!real) throw new RequestError(`not found: ${rel}`);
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
      throw new RequestError(`not a folder: ${rel}`);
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

  /**
   * Every file under the root, for "Go to file": in a repo, `git ls-files` of tracked files and
   * untracked ones not ignored; outside one, walkFiles. Opening one still goes through read.
   */
  async names(cwd: string): Promise<FileNames> {
    const { root, repo } = await this.#root(cwd);
    let paths: string[];
    if (repo) {
      const out = await this.#run(root, [
        'ls-files',
        '-z',
        '--cached',
        '--others',
        '--exclude-standard',
      ]);
      // A conflicted file is listed once per stage.
      paths = [...new Set(out.split('\0').filter(Boolean))];
    } else {
      paths = await walkFiles(root, MAX_FILE_NAMES + 1);
    }
    const truncated = paths.length > MAX_FILE_NAMES;
    return { root, paths: truncated ? paths.slice(0, MAX_FILE_NAMES) : paths, truncated };
  }

  /**
   * Read one file under the root as text, or say it is binary or too large to show. With `known`,
   * the hash the caller already holds, answers { unchanged: true } without reading the file when
   * its size and modified time show it has not changed since it was read with that hash.
   */
  async read(cwd: string, rel: string, known?: string): Promise<FileRead> {
    checkRelative(rel);
    const { root } = await this.#root(cwd);
    const real = await this.#resolve(root, rel);
    const info = await refused(stat(real));
    if (!info.isFile()) throw new RequestError(`not a file: ${rel}`);
    if (info.size > MAX_DIFF_BYTES) return { tooLarge: true };
    const seen = this.#hashes.get(real);
    if (
      known !== undefined &&
      seen?.hash === known &&
      seen.size === info.size &&
      seen.mtimeMs === info.mtimeMs
    ) {
      return { unchanged: true };
    }
    const bytes = await refused(readFile(real));
    const text = toText(bytes);
    if (!('text' in text)) return text;
    const hash = sha256(bytes);
    this.#hashes.delete(real);
    if (this.#now() - info.mtimeMs >= SETTLED_MS) {
      this.#hashes.set(real, { size: info.size, mtimeMs: info.mtimeMs, hash });
      const oldest = this.#hashes.keys().next().value;
      if (this.#hashes.size > MAX_HASHES && oldest !== undefined) this.#hashes.delete(oldest);
    }
    return isUtf8(bytes) ? { ...text, hash } : { ...text, hash, notUtf8: true };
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
      throw new RequestError(`cannot write inside .git: ${rel}`);
    }
    if (text.includes('\0')) throw new RequestError('cannot save binary content');
    const bytes = Buffer.from(text, 'utf8');
    if (bytes.length > MAX_DIFF_BYTES) throw new RequestError('file too large to save (over 2 MB)');
    const { root } = await this.#root(cwd);
    const real = await this.#resolve(root, rel);
    // The same check on the real path, so a link cannot lead a save into .git either.
    const inRepo = path.relative(await realpath(root), real);
    if (inRepo.split(path.sep).some((part) => part.toLowerCase() === '.git')) {
      throw new RequestError(`cannot write inside .git: ${rel}`);
    }
    const info = await refused(stat(real));
    if (!info.isFile()) throw new RequestError(`not a file: ${rel}`);
    const current = await refused(readFile(real));
    if (sha256(current) !== baseHash) return { conflict: true };
    // Saving is UTF-8 text, so it would replace every byte of another encoding.
    if (!isUtf8(current)) throw new RequestError(`cannot save a file that is not UTF-8: ${rel}`);
    await refused(writeFile(real, bytes));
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
