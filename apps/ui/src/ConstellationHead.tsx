import { type ConstellationRef, type FlightInfo, landingBranch, type Overlap } from '@fd/shared';
import { useState } from 'react';
import { noteLine, overlapCount } from './constellation';
import { useBoard } from './store';

const NO_NOTES: never[] = [];

/**
 * A constellation's heading in the sidebar (docs/SPEC.md, Constellation): its name, base, and
 * member count, what needs a look (shared files, predicted conflicts, members merged), and the
 * notes its members posted on the board, opened on demand.
 */
export function ConstellationHead({
  constellation,
  base,
  members,
  overlaps,
}: {
  constellation: ConstellationRef;
  base: string | null;
  members: readonly FlightInfo[];
  overlaps: ReadonlyMap<string, readonly Overlap[]>;
}) {
  const notes = useBoard((s) => s.boardNotes[constellation.id] ?? NO_NOTES);
  const [open, setOpen] = useState(false);
  const shared = overlapCount(members, overlaps);
  const conflicted = members.filter((f) => !f.merged && f.conflicts?.length).length;
  const merged = members.filter((f) => f.merged).length;
  const landing = landingBranch(constellation.name);
  return (
    <>
      <div
        className="constellation-head"
        title={`Constellation ${constellation.name}${base ? `, from ${base}` : ''}\nFinished members merge into ${landing}`}
      >
        <span className="constellation-name">{constellation.name}</span>
        {base && <span className="constellation-base">from {base}</span>}
        <span className="count">{members.length}</span>
      </div>
      <div className="constellation-status">
        {shared > 0 && (
          <span
            className="warn"
            title="Files more than one member edited. Merging them may conflict."
          >
            {shared} shared file{shared === 1 ? '' : 's'}
          </span>
        )}
        {conflicted > 0 && (
          <span
            className="warn"
            title="Members whose committed work would conflict if merged today."
          >
            {conflicted} would conflict
          </span>
        )}
        {merged > 0 && <span title={`Members whose work is in ${landing}.`}>{merged} merged</span>}
        <button
          type="button"
          className="constellation-notes-toggle"
          aria-expanded={open}
          title="Notes the members posted on their shared board"
          onClick={() => setOpen((o) => !o)}
        >
          {open ? 'Hide notes' : `Notes${notes.length > 0 ? ` (${notes.length})` : ''}`}
        </button>
      </div>
      {open && (
        <ol className="constellation-notes" aria-label={`${constellation.name} board notes`}>
          {notes.length === 0 ? (
            <li className="empty">
              No notes yet. Members post here to tell each other what they are changing.
            </li>
          ) : (
            notes.map((n) => {
              const line = noteLine(n);
              return (
                <li key={n.id}>
                  <span className="who">{line.who}</span>
                  <span className="when">{line.when}</span>
                  <p>{line.text}</p>
                </li>
              );
            })
          )}
        </ol>
      )}
    </>
  );
}
