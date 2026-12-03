import {
  type ConstellationRef,
  type FlightInfo,
  landingBranch,
  type MissionPlan,
  type Overlap,
  type PermissionAnswer,
} from '@fd/shared';
import { useState } from 'react';
import {
  collapsedMissionLine,
  missionFlightsToClose,
  missionOver,
  missionPhaseText,
  noteLine,
  overlapCount,
} from './constellation';
import { MissionControls } from './MissionControls';
import { PermissionCards } from './PermissionCards';
import { PlanCard } from './PlanCard';
import { useBoard } from './store';

const NO_NOTES: never[] = [];

/**
 * A constellation's heading in the sidebar (docs/SPEC.md, Constellation): its name, base, and
 * member count, what needs a look (shared files, predicted conflicts, members merged), and the
 * notes its members posted on the board, opened on demand. A mission's heading also collapses its
 * group to one line (its name, phase, and how many flights need you), and closes an ended
 * mission's exited flights.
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
  collapsed,
  onToggleCollapsed,
  onCloseMission,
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
  /** Whether a mission's group shows only this heading (remembered in layouts.json). */
  collapsed: boolean;
  onToggleCollapsed: () => void;
  /** Remove an ended mission's exited flights from the list. */
  onCloseMission: (missionId: string) => void;
}) {
  const notes = useBoard((s) => s.boardNotes[constellation.id] ?? NO_NOTES);
  // A constellation led by a Flight Director is a mission.
  const mission = useBoard((s) => s.missions.find((m) => m.id === constellation.id));
  const [open, setOpen] = useState(false);
  const shared = overlapCount(members, overlaps);
  const conflicted = members.filter((f) => !f.merged && f.conflicts?.length).length;
  const merged = members.filter((f) => f.merged).length;
  const landing = landingBranch(constellation.name);
  const line = mission && collapsed ? collapsedMissionLine(mission, members) : null;
  const closable =
    mission && missionOver(mission) ? missionFlightsToClose(mission.id, members).length : 0;
  return (
    <>
      <div
        className={`constellation-head ${line ? 'collapsed' : ''} ${line?.needs ? 'needs-you' : ''}`}
        title={
          mission
            ? `Mission ${mission.name}: ${mission.goal}\nThe work lands on ${mission.base}`
            : // With no mission there is no Flight Director to merge the members' work anywhere.
              `Constellation ${constellation.name}${base ? `, from ${base}` : ''}`
        }
      >
        {mission && (
          <button
            type="button"
            className="mission-toggle"
            aria-expanded={!collapsed}
            aria-label={`${mission.name}: ${collapsed ? 'show' : 'hide'} its flights`}
            title={collapsed ? "Show this mission's flights" : 'Collapse this mission to one line'}
            onClick={onToggleCollapsed}
          />
        )}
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
        {line ? (
          <>
            <span className={`collapsed-phase phase-${mission?.phase}`}>{line.phase}</span>
            {line.needs && <span className="collapsed-needs">{line.needs}</span>}
          </>
        ) : (
          (mission?.base ?? base) && (
            <span className="constellation-base">on {mission?.base ?? base}</span>
          )
        )}
        <span className="count">{members.length}</span>
        {mission && closable > 0 && (
          <button
            type="button"
            className="sidebar-link mission-close"
            title={
              closable < members.length
                ? `Remove this mission's ${closable} exited flight${closable === 1 ? '' : 's'} from the list. A flight still running stays. The mission's log is kept.`
                : "Remove this mission's flights from the list. Its log is kept."
            }
            onClick={() => onCloseMission(mission.id)}
          >
            Close mission
          </button>
        )}
      </div>
      {!line && (
        <>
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
            {merged > 0 && (
              <span title={`Members whose work is in ${landing}`}>{merged} merged</span>
            )}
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
      )}
    </>
  );
}
