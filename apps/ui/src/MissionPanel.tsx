import type { FlightInfo, MissionLogEntry, MissionPlan, PermissionAnswer } from '@fd/shared';
import { useEffect, useState } from 'react';
import { crewRows, logLabel, missionPhaseText } from './constellation';
import { MissionControls } from './MissionControls';
import { PermissionCards } from './PermissionCards';
import { PlanCard } from './PlanCard';
import { StatusDot } from './StatusDot';
import { useBoard } from './store';

/** What the mission view does, from the board. */
export interface MissionActions {
  /** Fetch a mission's full log into the store (live lines are added as they come). */
  loadLog: (missionId: string) => Promise<void>;
  approvePlan: (missionId: string, plan: MissionPlan) => Promise<void>;
  changePlan: (missionId: string, text: string) => Promise<void>;
  answerPermission: (missionId: string, cardId: string, answer: PermissionAnswer) => Promise<void>;
  /** Show a flight on the board. */
  showFlight: (flightId: string) => void;
  /** Abandon a mission that has not landed. */
  abandon: (missionId: string) => Promise<void>;
  /** Resume an exited flight in place (a stopped mission's Director). */
  resumeFlight: (flight: FlightInfo) => void;
}

const NO_LOG: MissionLogEntry[] = [];

const time = (at: number) =>
  new Date(at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' });

/**
 * A mission at a glance (docs/SPEC.md, Flight Director, step 5), in a tile beside the flights:
 * the goal and phase, the plan, permissions waiting on you, the crew, and the log, newest first.
 */
export function MissionPanel({
  missionId,
  actions,
}: {
  missionId: string;
  actions: MissionActions;
}) {
  const mission = useBoard((s) => s.missions.find((m) => m.id === missionId));
  const missionsKnown = useBoard((s) => s.missionsKnown);
  const flights = useBoard((s) => s.flights);
  const log = useBoard((s) => s.missionLogs[missionId] ?? NO_LOG);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    actions
      .loadLog(missionId)
      .catch((err: unknown) =>
        setError(`The log could not be read: ${err instanceof Error ? err.message : String(err)}`),
      );
  }, [actions, missionId]);

  // Until the daemon's list arrives, a restored tab cannot tell a gone mission from one not sent yet.
  if (!mission && !missionsKnown) return null;
  if (!mission) return <p className="empty">This mission is no longer known to FlightDirector.</p>;
  const director = flights.find((f) => f.id === mission.directorId);
  const crew = crewRows(mission, flights);
  return (
    <div className="mission-panel">
      <header>
        <h2 title={mission.name}>{mission.name}</h2>
        <p className="mission-goal">{mission.goal}</p>
        <p className={`mission-phase phase-${mission.phase}`}>
          {missionPhaseText(mission)}
          {mission.phase !== 'landed' && mission.phase !== 'abandoned' && (
            <span className="muted"> · lands on {mission.base}</span>
          )}
        </p>
        {director && !director.exit && (
          <button
            type="button"
            className="link-button"
            title="Show the Flight Director: talk to it in its tile"
            onClick={() => actions.showFlight(director.id)}
          >
            Talk to the Director
          </button>
        )}
        <MissionControls mission={mission} director={director} />
      </header>

      <PermissionCards
        mission={mission}
        onAnswer={(cardId, answer) => actions.answerPermission(mission.id, cardId, answer)}
      />
      {mission.phase === 'approval' && (
        <PlanCard
          mission={mission}
          onApprove={(plan) => actions.approvePlan(mission.id, plan)}
          onChange={(text) => actions.changePlan(mission.id, text)}
        />
      )}

      <section>
        <h3>Crew</h3>
        {crew.length === 0 ? (
          <p className="muted">The Director has not planned the crew yet.</p>
        ) : (
          <ul className="mission-crew">
            {crew.map((m) => (
              <li key={m.name}>
                <button
                  type="button"
                  disabled={!m.flight}
                  title={m.flight ? `Show ${m.name} on the board` : `${m.name} has not started yet`}
                  onClick={() => m.flight && actions.showFlight(m.flight.id)}
                >
                  {m.flight && <StatusDot status={m.flight.status} />}
                  <strong>{m.name}</strong>
                  <span className="crew-state">{m.state}</span>
                </button>
                <p className="crew-task">{m.task}</p>
                {m.owns.length > 0 && (
                  <p className="crew-owns" title={`Owns: ${m.owns.join(', ')}`}>
                    owns {m.owns.join(', ')}
                  </p>
                )}
              </li>
            ))}
          </ul>
        )}
      </section>

      <section>
        <h3>Log</h3>
        {error && <p className="error">{error}</p>}
        {log.length === 0 ? (
          <p className="muted">Nothing yet.</p>
        ) : (
          <ol className="mission-log">
            {log
              .map((e, i) => ({ e, i }))
              .reverse()
              .map(({ e, i }) => (
                // The log only grows at its end, so a line's place in it is a stable key.
                <li key={i} className={`log-${e.kind}`}>
                  <span className="log-when">{time(e.at)}</span>
                  <span className="log-kind">{logLabel(e.kind)}</span>
                  <span className="log-text">
                    {e.member && <strong>{e.member} </strong>}
                    {e.text}
                  </span>
                </li>
              ))}
          </ol>
        )}
      </section>
    </div>
  );
}
