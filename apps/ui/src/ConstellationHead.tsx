import {
  type ConstellationRef,
  type FlightInfo,
  landingBranch,
  type MissionPlan,
  type Overlap,
  type PermissionAnswer,
} from '@fd/shared';
import { useState } from 'react';
import { missionPhaseText, noteLine, overlapCount } from './constellation';
import { MissionControls } from './MissionControls';
import { PermissionCards } from './PermissionCards';
import { PlanCard } from './PlanCard';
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
  onApprovePlan,
  onChangePlan,
  onAnswerPermission,
  onOpenMission,
}: {
  constellation: ConstellationRef;
  base: string | null;
  members: readonly FlightInfo[];
  overlaps: ReadonlyMap<string, readonly Overlap[]>;
  /** A mission's plan card (docs/SPEC.md, Flight Director, step 2). */
  onApprovePlan: (missionId: string, plan: MissionPlan) => Promise<void>;
  onChangePlan: (missionId: string, text: string) => Promise<void>;
  /** A mission's permission cards (step 4). */
  onAnswerPermission: (
    missionId: string,
    cardId: string,
    answer: PermissionAnswer,
  ) => Promise<void>;
  /** Open a mission's view in a tile (step 5). */
  onOpenMission: (missionId: string, name: string) => void;
}) {
  const notes = useBoard((s) => s.boardNotes[constellation.id] ?? NO_NOTES);
  // A constellation led by a Flight Director is a mission.
  const mission = useBoard((s) => s.missions.find((m) => m.id === constellation.id));
  const [open, setOpen] = useState(false);
  const shared = overlapCount(members, overlaps);
  const conflicted = members.filter((f) => !f.merged && f.conflicts?.length).length;
  const merged = members.filter((f) => f.merged).length;
  const landing = landingBranch(constellation.name);
  return (
    <>
      <div
        className="constellation-head"
        title={
          mission
            ? `Mission ${mission.name}: ${mission.goal}\nThe work lands on ${mission.base}`
            : // With no mission there is no Flight Director to merge the members' work anywhere.
              `Constellation ${constellation.name}${base ? `, from ${base}` : ''}`
        }
      >
        {mission ? (
          <button
            type="button"
            className="constellation-name mission-open"
            title="Open the mission view: its plan, crew, permissions, and log"
            onClick={() => onOpenMission(mission.id, mission.name)}
          >
            {constellation.name}
          </button>
        ) : (
          <span className="constellation-name">{constellation.name}</span>
        )}
        {(mission?.base ?? base) && (
          <span className="constellation-base">on {mission?.base ?? base}</span>
        )}
        <span className="count">{members.length}</span>
      </div>
      {mission && (
        <div className={`mission-phase phase-${mission.phase}`} aria-live="polite">
          {missionPhaseText(mission)}
        </div>
      )}
      {mission && (
        <PermissionCards
          mission={mission}
          onAnswer={(cardId, answer) => onAnswerPermission(mission.id, cardId, answer)}
        />
      )}
      {mission && (mission.phase === 'stopped' || mission.landRefused) && (
        <MissionControls
          mission={mission}
          director={members.find((f) => f.id === mission.directorId)}
        />
      )}
      {mission?.phase === 'approval' && (
        <PlanCard
          mission={mission}
          onApprove={(plan) => onApprovePlan(mission.id, plan)}
          onChange={(text) => onChangePlan(mission.id, text)}
        />
      )}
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
            title="Members whose committed work would conflict if merged today"
          >
            {conflicted} would conflict
          </span>
        )}
        {merged > 0 && <span title={`Members whose work is in ${landing}`}>{merged} merged</span>}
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
