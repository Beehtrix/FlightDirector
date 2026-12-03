import type { MissionInfo } from '@fd/shared';
import { useState } from 'react';
import { missionPhaseText, missionWhen } from './constellation';

/** How many past missions show before More. */
const HISTORY_SHOWN = 5;

const day = (at: number) =>
  new Date(at).toLocaleDateString([], { day: 'numeric', month: 'short', year: 'numeric' });

/**
 * Past missions, newest first (docs/SPEC.md, Flight Director, step 5): those that are over, and
 * those whose flights have all been closed. A click opens the mission view, read-only. Hidden
 * while there are none.
 */
export function MissionHistory({
  missions,
  open,
  onToggle,
  onOpen,
}: {
  /** The past missions, newest first (pastMissions). */
  missions: readonly MissionInfo[];
  /** Whether the section is expanded; collapsed, only its heading shows. */
  open: boolean;
  onToggle: () => void;
  onOpen: (id: string, name: string) => void;
}) {
  const [all, setAll] = useState(false);
  if (missions.length === 0) return null;
  const shown = !open ? [] : all ? missions : missions.slice(0, HISTORY_SHOWN);
  return (
    <div className="recent-folders mission-history">
      <button
        type="button"
        className="control-label section-toggle"
        aria-expanded={open}
        title={open ? 'Hide past missions' : 'Show past missions'}
        onClick={onToggle}
      >
        Mission history <span className="count">{missions.length}</span>
      </button>
      <ul>
        {shown.map((m) => {
          const how = `${missionPhaseText(m)}, ${day(missionWhen(m))}`;
          return (
            <li key={m.id}>
              <button
                type="button"
                className="recent-start"
                title={`Open the mission ${m.name}, read-only: its goal, crew, and log. ${how}.`}
                onClick={() => onOpen(m.id, m.name)}
              >
                {m.name}
              </button>
              <span className={`history-how phase-${m.phase}`}>{day(missionWhen(m))}</span>
            </li>
          );
        })}
      </ul>
      {open && missions.length > HISTORY_SHOWN && (
        <button type="button" className="sidebar-link" onClick={() => setAll((a) => !a)}>
          {all ? 'Fewer' : `More (${missions.length - HISTORY_SHOWN})`}
        </button>
      )}
    </div>
  );
}
