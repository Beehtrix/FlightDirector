import type { FlightInfo, SavedLaunch } from '@fd/shared';
import { useEffect, useState } from 'react';
import type { LaunchApi } from './daemon';
import { notStartedNote } from './launchForm';
import { missionFromSavedConstellation, missionRequest } from './missionRequest';

/** What a saved launch's button starts, for its tooltip. */
export function savedLaunchTip(l: SavedLaunch): string {
  if (l.mission) {
    const goal = l.mission.goal.replace(/\s+/g, ' ');
    return `Start the mission ${l.name}: ${goal.length > 200 ? `${goal.slice(0, 200)}...` : goal}`;
  }
  const names = l.flights.map((f) => f.name).join(', ');
  if (l.constellation) return `Start the mission ${l.name}, with its crew: ${names}`;
  return `Start the ${l.flights.length} flight${l.flights.length === 1 ? '' : 's'} in ${l.name}: ${names}`;
}

/**
 * Saved launches as one-click buttons under Launch: a click starts every flight in that launch,
 * the same as loading it in the Launch dialog and pressing Launch (docs/SPEC.md, Launches). A
 * constellation saved before missions starts a mission with its crew written.
 * Reloaded whenever `reload` changes, so edits in the dialog show up once it closes.
 */
export function SavedLaunches({
  launches,
  reload,
  onLaunched,
}: {
  launches: LaunchApi;
  reload: unknown;
  onLaunched: (flights: FlightInfo[], adding: boolean) => void;
}) {
  const [saved, setSaved] = useState<SavedLaunch[]>([]);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  // biome-ignore lint/correctness/useExhaustiveDependencies: reload is only a trigger to read again
  useEffect(() => {
    let live = true;
    launches.get().then(
      (state) => {
        if (live) setSaved(state.launches);
      },
      // The Launch dialog reports a load failure; here the buttons just stay hidden.
      () => {
        if (live) setSaved([]);
      },
    );
    return () => {
      live = false;
    };
  }, [launches, reload]);

  if (saved.length === 0) return null;

  const start = async (launch: SavedLaunch) => {
    setError(null);
    setBusy(launch.name);
    try {
      if (launch.mission) {
        const { director } = await launches.startMission(launch.mission);
        onLaunched([director], false);
        return;
      }
      // A constellation saved before missions starts as a mission with its crew written.
      if (launch.constellation) {
        const body = missionRequest(missionFromSavedConstellation(launch, () => 0));
        if (typeof body === 'string') {
          setError(body);
          return;
        }
        const { director } = await launches.startMission(body);
        onLaunched([director], false);
        return;
      }
      const { started, failed } = await launches.start(launch.flights);
      onLaunched(started, false);
      if (failed.length > 0) {
        setError(notStartedNote(started.length, failed));
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(null);
    }
  };

  return (
    <div className="saved-launches">
      <span className="control-label">Saved launches</span>
      <div className="saved-launch-list">
        {saved.map((l) => (
          <button
            key={l.name}
            type="button"
            disabled={busy !== null}
            title={savedLaunchTip(l)}
            onClick={() => void start(l)}
          >
            {busy === l.name ? 'Launching...' : l.name}
          </button>
        ))}
      </div>
      {error && <p className="error">{error}</p>}
    </div>
  );
}
