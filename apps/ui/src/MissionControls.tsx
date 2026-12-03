import type { FlightInfo, MissionInfo } from '@fd/shared';
import { useContext, useState } from 'react';
import { MissionContext } from './boardContext';

/** A mission that is over takes no more actions. */
const over = (m: MissionInfo) => m.phase === 'landed' || m.phase === 'abandoned';

/** Ask before abandoning a mission, saying what that does. Shared with its heading's menu. */
export const confirmAbandon = (mission: Pick<MissionInfo, 'name' | 'base'>): boolean =>
  window.confirm(
    `Abandon the mission ${mission.name}?\n\nIts Director and members are stopped, and its worktrees are removed (any with uncommitted changes is kept). Nothing lands on ${mission.base}. Work that was never merged stays on its branch.`,
  );

/**
 * What a mission needs from the user beyond its cards (docs/SPEC.md, Flight Director, step 6): why
 * a landing is waiting, and for a mission whose Director ended before landing, Resume and
 * Abandon. A landed mission says its Director is still there to talk to.
 */
export function MissionControls({
  mission,
  director,
}: {
  mission: MissionInfo;
  /** The Director's flight, if it is still on the board. */
  director: FlightInfo | undefined;
}) {
  const actions = useContext(MissionContext);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  if (!actions) return null;

  const run = async (work: () => Promise<void>) => {
    setBusy(true);
    setError(null);
    try {
      await work();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };
  const abandon = () => {
    if (confirmAbandon(mission)) void run(() => actions.abandon(mission.id));
  };
  const stopped = mission.phase === 'stopped';
  const canResume = stopped && director?.exit && director.hasConversation && director.sessionId;

  return (
    <div className="mission-controls">
      {mission.landRefused && !over(mission) && (
        <p className="mission-blocked" title={mission.landRefused}>
          <strong>Landing is waiting.</strong> {mission.landRefused}
        </p>
      )}
      {stopped && (
        <p className="mission-blocked">
          <strong>The Director ended before landing.</strong> Resume it to carry on, or abandon the
          mission.
        </p>
      )}
      {mission.phase === 'landed' && director && !director.exit && (
        <p className="mission-note">
          The Director is still here if you have questions. Stop or close its flight when you are
          done, and its worktree goes too.
        </p>
      )}
      {!over(mission) && (
        <div className="row">
          {canResume && director && (
            <button
              type="button"
              className="primary"
              disabled={busy}
              title="Start the Director again with its conversation, where it left off"
              onClick={() => actions.resumeFlight(director)}
            >
              Resume the Director
            </button>
          )}
          <button
            type="button"
            disabled={busy}
            title={`Stop this mission for good: its flights stop and its worktrees are removed. Nothing lands on ${mission.base}; unmerged work stays on its branch.`}
            onClick={abandon}
          >
            Abandon mission...
          </button>
        </div>
      )}
      {error && <p className="error">{error}</p>}
    </div>
  );
}
