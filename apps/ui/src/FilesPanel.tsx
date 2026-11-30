import type { ChangeKind, DirEntry, DirListing } from '@fd/shared';
import { useCallback, useEffect, useRef, useState } from 'react';
import type { GitApi } from './GitPanel';
import { useBoard } from './store';

const LETTER: Record<ChangeKind, string> = {
  added: 'A',
  modified: 'M',
  deleted: 'D',
  renamed: 'R',
  copied: 'C',
  typechange: 'T',
  untracked: 'U',
  conflicted: '!',
};

export type OpenFile = (flightId: string, path: string, name: string) => void;

type Loaded = DirListing | { error: string };

/**
 * The Files view: the flight's folder as a read-only tree (docs/SPEC.md, Files view). Folders load
 * when expanded; open folders reload whenever the daemon says the repo changed.
 */
export function FilesPanel({
  flightId,
  git,
  onOpenFile,
}: {
  flightId: string | null;
  git: GitApi;
  onOpenFile: OpenFile;
}) {
  const tick = useBoard((s) => (flightId ? (s.gitTicks[flightId] ?? 0) : 0));
  const [dirs, setDirs] = useState<Map<string, Loaded>>(new Map());
  const [expanded, setExpanded] = useState<Set<string>>(new Set());
  // The flight shown now; a listing that arrives for an earlier one is dropped.
  const shown = useRef(flightId);
  shown.current = flightId;

  const load = useCallback(
    async (id: string, path: string) => {
      let loaded: Loaded;
      try {
        loaded = await git.listDir(id, path);
      } catch (err) {
        loaded = { error: err instanceof Error ? err.message : String(err) };
      }
      if (shown.current !== id) return;
      setDirs((m) => new Map(m).set(path, loaded));
    },
    [git],
  );

  // A different flight starts from its root, collapsed.
  useEffect(() => {
    setDirs(new Map());
    setExpanded(new Set());
    if (flightId) void load(flightId, '');
  }, [flightId, load]);

  // The repo changed: reload the root and every open folder.
  // biome-ignore lint/correctness/useExhaustiveDependencies: tick only triggers a reload; expanded is read at that moment
  useEffect(() => {
    if (!flightId || tick === 0) return;
    for (const path of ['', ...expanded]) void load(flightId, path);
  }, [tick]);

  if (!flightId) return <p className="git-note">Focus a flight to see its files.</p>;
  const root = dirs.get('');
  if (!root) return <p className="git-note">Reading the folder...</p>;
  if ('error' in root) return <p className="git-note error">{root.error}</p>;

  const toggle = (entry: DirEntry) => {
    if (expanded.has(entry.path)) {
      // Collapsing also closes every folder inside it, so none of them reloads on repo changes
      // while out of sight. Expanding again shows the last listing and reads it fresh.
      const inner = `${entry.path}/`;
      setExpanded(new Set([...expanded].filter((p) => p !== entry.path && !p.startsWith(inner))));
      return;
    }
    setExpanded(new Set(expanded).add(entry.path));
    void load(flightId, entry.path);
  };

  const rows = (listing: Loaded | undefined, depth: number): React.ReactNode => {
    if (!listing)
      return (
        <li className="tree-note" style={{ paddingLeft: indent(depth) }}>
          ...
        </li>
      );
    if ('error' in listing) {
      return (
        <li className="tree-note error" style={{ paddingLeft: indent(depth) }}>
          {listing.error}
        </li>
      );
    }
    if (listing.entries.length === 0) {
      return (
        <li className="tree-note" style={{ paddingLeft: indent(depth) }}>
          Empty folder
        </li>
      );
    }
    return listing.entries.map((entry) => {
      const open = expanded.has(entry.path);
      const classes = [
        'tree-row',
        entry.ignored ? 'ignored' : '',
        entry.kind === 'outside' ? 'outside' : '',
        entry.status ? `kind-${entry.status}` : '',
      ].join(' ');
      return (
        <li key={entry.path}>
          <button
            type="button"
            className={classes}
            style={{ paddingLeft: indent(depth) }}
            disabled={entry.kind === 'outside'}
            title={
              entry.kind === 'outside'
                ? `${entry.path} (a link that leads outside this folder)`
                : entry.path
            }
            aria-expanded={entry.kind === 'dir' ? open : undefined}
            onClick={() =>
              entry.kind === 'dir'
                ? toggle(entry)
                : entry.kind === 'file' && onOpenFile(flightId, entry.path, entry.name)
            }
          >
            <span className="chevron">{entry.kind === 'dir' ? (open ? '▾' : '▸') : ''}</span>
            <span className="tree-name">{entry.name}</span>
            {entry.status && (
              <span className="tree-status">
                {entry.kind === 'dir' ? '•' : LETTER[entry.status]}
              </span>
            )}
          </button>
          {entry.kind === 'dir' && open && <ul>{rows(dirs.get(entry.path), depth + 1)}</ul>}
        </li>
      );
    });
  };

  return (
    <div className="files">
      <div className="git-subhead" title={root.root}>
        {root.root.split(/[\\/]/).filter(Boolean).at(-1) ?? root.root}
      </div>
      <ul className="tree">{rows(root, 0)}</ul>
    </div>
  );
}

function indent(depth: number): number {
  return 8 + depth * 12;
}
