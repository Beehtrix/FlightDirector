import { errorText, type FlightInfo, type MissionInfo } from '@fd/shared';
import { useContext, useRef, useState } from 'react';
import { MissionContext } from './boardContext';
import { InlineConfirm } from './InlineConfirm';
import { abandonConfirm } from './rowActions';

/** A mission that is over takes no more actions. */
const over = (m: MissionInfo) => m.phase === 'landed' || m.phase === 'abandoned';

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
  const [asking, setAsking] = useState(false);
  const abandonButton = useRef<HTMLButtonElement>(null);
  if (!actions) return null;

  const run = async (work: () => Promise<void>) => {
    setBusy(true);
    setError(null);
    try {
      await work();
    } catch (err) {
      setError(errorText(err));
    } finally {
      setBusy(false);
    }
  };
  // Abandon asks first, in place of its button (#207).
  const abandon = (yes: boolean) => {
    setAsking(false);
    if (yes) void run(() => actions.abandon(mission.id));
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
          {asking ? (
            <InlineConfirm
              {...abandonConfirm(mission)}
              onAnswer={abandon}
              returnFocus={() => abandonButton.current?.focus()}
            />
          ) : (
            <button
              ref={abandonButton}
              type="button"
              className="quiet"
              disabled={busy}
              title={`Stop this mission for good: its flights stop and its worktrees are removed. Nothing lands on ${mission.base}; unmerged work stays on its branch.`}
              onClick={() => setAsking(true)}
            >
              Abandon mission...
            </button>
          )}
        </div>
      )}
      {error && <p className="error">{error}</p>}
    </div>
  );
}
