import type { ChangeKind, DiffSpec, FileChange, GitSummary } from '@fd/shared';
import { useEffect, useState } from 'react';
import { useBoard } from './store';
import { relativeTime } from './time';

/** Daemon calls the git panel and diff tiles use, bound to the connection by the app. */
export interface GitApi {
  summary(flightId: string): Promise<GitSummary | null>;
  diff(flightId: string, spec: DiffSpec): Promise<import('@fd/shared').DiffResponse>;
  commitFiles(flightId: string, sha: string): Promise<FileChange[]>;
}

const KIND_LETTER: Record<ChangeKind, string> = {
  added: 'A',
  modified: 'M',
  deleted: 'D',
  renamed: 'R',
  copied: 'C',
  typechange: 'T',
  untracked: 'U',
  conflicted: '!',
};

export type OpenDiff = (flightId: string, spec: DiffSpec, title: string) => void;

type Load =
  | { kind: 'loading' }
  | { kind: 'ready'; summary: GitSummary | null }
  | { kind: 'error'; message: string };

/** The read-only git panel for one flight (docs/SPEC.md, Git panel). */
export function GitPanel({
  flightId,
  git,
  onOpenDiff,
}: {
  flightId: string | null;
  git: GitApi;
  onOpenDiff: OpenDiff;
}) {
  const tick = useBoard((s) => (flightId ? (s.gitTicks[flightId] ?? 0) : 0));
  const [load, setLoad] = useState<Load>({ kind: 'loading' });

  // biome-ignore lint/correctness/useExhaustiveDependencies: tick only triggers a refetch when the daemon says the repo changed
  useEffect(() => {
    if (!flightId) return;
    let cancelled = false;
    git.summary(flightId).then(
      (summary) => !cancelled && setLoad({ kind: 'ready', summary }),
      (err: unknown) => !cancelled && setLoad({ kind: 'error', message: String(err) }),
    );
    return () => {
      cancelled = true;
    };
  }, [flightId, git, tick]);

  if (!flightId) return <p className="git-note">Focus a flight to see its repository.</p>;
  if (load.kind === 'loading') return <p className="git-note">Reading the repository...</p>;
  if (load.kind === 'error') return <p className="git-note error">{load.message}</p>;
  if (!load.summary) return <p className="git-note">This folder is not in a git repository.</p>;

  const { status, base, commits, ahead } = load.summary;
  const open = (spec: DiffSpec, file: FileChange, label: string) =>
    onOpenDiff(flightId, spec, `${fileName(file.path)} (${label})`);

  return (
    <div className="git-sections">
      <details open>
        <summary>Branch</summary>
        <div className="git-branch">
          <div className="git-branch-name">{status.branch ?? 'detached HEAD'}</div>
          <div className="git-meta">
            {status.upstream
              ? `${status.upstream} · ${status.ahead} ahead, ${status.behind} behind`
              : 'no upstream'}
          </div>
        </div>
      </details>

      <details open>
        <summary>
          Changes <span className="count">{status.staged.length + status.unstaged.length}</span>
        </summary>
        {status.staged.length === 0 && status.unstaged.length === 0 && (
          <p className="git-note">No changes.</p>
        )}
        {status.staged.length > 0 && (
          <FileList
            title="Staged"
            files={status.staged}
            onOpen={(f) =>
              open({ kind: 'staged', path: f.path, origPath: f.origPath }, f, 'staged')
            }
          />
        )}
        {status.unstaged.length > 0 && (
          <FileList
            title="Not staged"
            files={status.unstaged}
            onOpen={(f) => open({ kind: 'unstaged', path: f.path }, f, 'working tree')}
          />
        )}
      </details>

      <details open>
        <summary>
          Commits{' '}
          <span className="count">
            {ahead && base ? `${commits.length} not on ${base}` : 'recent'}
          </span>
        </summary>
        <ul className="git-commits">
          {commits.map((c) => (
            <CommitRow
              key={c.sha}
              flightId={flightId}
              git={git}
              commit={c}
              onOpenDiff={onOpenDiff}
            />
          ))}
        </ul>
      </details>
    </div>
  );
}

function FileList({
  title,
  files,
  onOpen,
}: {
  title: string;
  files: FileChange[];
  onOpen: (file: FileChange) => void;
}) {
  return (
    <>
      <div className="git-subhead">
        {title} <span className="count">{files.length}</span>
      </div>
      <ul className="git-files">
        {files.map((f) => (
          <li key={`${f.kind}:${f.path}`}>
            <button
              type="button"
              onClick={() => onOpen(f)}
              title={f.origPath ? `${f.origPath} -> ${f.path}` : f.path}
            >
              <span className={`kind kind-${f.kind}`}>{KIND_LETTER[f.kind]}</span>
              <span className="file">{fileName(f.path)}</span>
              <span className="dir">{dirName(f.path)}</span>
            </button>
          </li>
        ))}
      </ul>
    </>
  );
}

function CommitRow({
  flightId,
  git,
  commit,
  onOpenDiff,
}: {
  flightId: string;
  git: GitApi;
  commit: GitSummary['commits'][number];
  onOpenDiff: OpenDiff;
}) {
  const [files, setFiles] = useState<FileChange[] | null>(null);
  const [open, setOpen] = useState(false);

  const toggle = async () => {
    setOpen(!open);
    if (!files) setFiles(await git.commitFiles(flightId, commit.sha).catch(() => []));
  };

  return (
    <li>
      <button type="button" className="git-commit" onClick={toggle} aria-expanded={open}>
        <span className="subject">{commit.subject}</span>
        <span className="git-meta">
          {commit.short} · {commit.author} · {relativeTime(commit.time)}
        </span>
      </button>
      {open && files && (
        <ul className="git-files nested">
          {files.map((f) => (
            <li key={f.path}>
              <button
                type="button"
                onClick={() =>
                  onOpenDiff(
                    flightId,
                    { kind: 'commit', sha: commit.sha, path: f.path, origPath: f.origPath },
                    `${fileName(f.path)} (${commit.short})`,
                  )
                }
                title={f.path}
              >
                <span className={`kind kind-${f.kind}`}>{KIND_LETTER[f.kind]}</span>
                <span className="file">{fileName(f.path)}</span>
                <span className="dir">{dirName(f.path)}</span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </li>
  );
}

function fileName(p: string): string {
  return p.slice(p.lastIndexOf('/') + 1);
}

function dirName(p: string): string {
  const i = p.lastIndexOf('/');
  return i < 0 ? '' : p.slice(0, i);
}
