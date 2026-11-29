// Pure parsers for the fixed git commands the daemon runs (docs/SPEC.md, Git panel). Every
// command uses NUL or control-character separators, so paths with spaces or quotes are safe.
import type { ChangeKind, CommitInfo, FileChange, GitStatus } from '@fd/shared';

/** A status letter from porcelain v2 (XY) or --name-status, as a change kind. */
function kindOf(letter: string): ChangeKind | null {
  switch (letter) {
    case 'A':
      return 'added';
    case 'M':
      return 'modified';
    case 'D':
      return 'deleted';
    case 'R':
      return 'renamed';
    case 'C':
      return 'copied';
    case 'T':
      return 'typechange';
    default:
      return null;
  }
}

/** `git status --porcelain=v2 --branch -z --untracked-files=normal` */
export function parseStatus(out: string): GitStatus {
  const status: GitStatus = {
    branch: null,
    detached: false,
    upstream: null,
    ahead: 0,
    behind: 0,
    staged: [],
    unstaged: [],
  };
  const fields = out.split('\0');
  for (let i = 0; i < fields.length; i++) {
    const line = fields[i] as string;
    if (line === '') continue;

    if (line.startsWith('# ')) {
      const [key, ...rest] = line.slice(2).split(' ');
      const value = rest.join(' ');
      if (key === 'branch.head') {
        status.detached = value === '(detached)';
        status.branch = status.detached ? null : value;
      } else if (key === 'branch.upstream') {
        status.upstream = value;
      } else if (key === 'branch.ab') {
        const m = /^\+(\d+) -(\d+)$/.exec(value);
        if (m) {
          status.ahead = Number(m[1]);
          status.behind = Number(m[2]);
        }
      }
      continue;
    }

    const type = line[0];
    if (type === '?') {
      status.unstaged.push({ path: line.slice(2), kind: 'untracked' });
    } else if (type === 'u') {
      // u XY sub m1 m2 m3 mW h1 h2 h3 path
      status.unstaged.push({ path: line.split(' ').slice(10).join(' '), kind: 'conflicted' });
    } else if (type === '1' || type === '2') {
      // 1 XY sub mH mI mW hH hI path
      // 2 XY sub mH mI mW hH hI Xscore path, then origPath as the next NUL field
      const parts = line.split(' ');
      const xy = parts[1] ?? '..';
      const path = parts.slice(type === '1' ? 8 : 9).join(' ');
      const origPath = type === '2' ? fields[++i] : undefined;
      const add = (list: FileChange[], letter: string) => {
        const kind = kindOf(letter);
        if (!kind) return;
        list.push(
          origPath !== undefined && (kind === 'renamed' || kind === 'copied')
            ? { path, kind, origPath }
            : { path, kind },
        );
      };
      add(status.staged, xy[0] ?? '.');
      add(status.unstaged, xy[1] ?? '.');
    }
  }
  return status;
}

export const LOG_FORMAT = '%H%x1f%h%x1f%an%x1f%at%x1f%s%x1e';

/** `git log --format=LOG_FORMAT` */
export function parseLog(out: string): CommitInfo[] {
  return out
    .split('\x1e')
    .map((record) => record.trim())
    .filter((record) => record !== '')
    .map((record) => {
      const [sha = '', short = '', author = '', time = '0', ...subject] = record.split('\x1f');
      return { sha, short, author, time: Number(time) * 1000, subject: subject.join('\x1f') };
    });
}

/** `git diff-tree -r -z --name-status --no-commit-id <sha>` (also `git diff -z --name-status`) */
export function parseNameStatus(out: string): FileChange[] {
  const fields = out.split('\0');
  const changes: FileChange[] = [];
  for (let i = 0; i < fields.length; i++) {
    const status = fields[i] as string;
    if (status === '') continue;
    const kind = kindOf(status[0] ?? '');
    if (!kind) continue;
    if (kind === 'renamed' || kind === 'copied') {
      const origPath = fields[++i] ?? '';
      const path = fields[++i] ?? '';
      changes.push({ path, kind, origPath });
    } else {
      changes.push({ path: fields[++i] ?? '', kind });
    }
  }
  return changes;
}
