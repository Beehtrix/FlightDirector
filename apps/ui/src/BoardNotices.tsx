// The notices across the top of the board (#304): the daemon connection lost, an error the daemon
// carried on from, and layouts or flights that cannot be saved.
import { daemonErrorNotice } from './daemonError';
import { confirmUnsaved, useBoard } from './store';

export function BoardNotices({ onReconnect }: { onReconnect: () => void }) {
  const disconnected = useBoard((s) => s.disconnected);
  const daemonError = useBoard((s) => s.daemonError);
  const layoutsUnsaved = useBoard((s) => s.layoutsUnsaved);
  const resumeUnsaved = useBoard((s) => s.resumeUnsaved);
  return (
    <>
      {disconnected && (
        <p className="board-notice board-disconnected" role="alert">
          <span>
            Disconnected from FlightDirector. The board is out of date, and what you type does not
            reach your flights.
          </span>
          <button
            type="button"
            className="primary"
            title="Connect again and show the flights as they are now"
            onClick={() => {
              if (confirmUnsaved('Reconnect')) onReconnect();
            }}
          >
            Reconnect
          </button>
        </p>
      )}
      {daemonError && (
        <p className="board-notice board-daemon-error" role="status">
          <span>
            {daemonErrorNotice(daemonError)}
            <span className="reason">Last error: {daemonError.reason}</span>
          </span>
          <button
            type="button"
            title="Hide this notice. It comes back if the daemon hits another error."
            onClick={() => useBoard.setState({ daemonError: null })}
          >
            Dismiss
          </button>
        </p>
      )}
      {layoutsUnsaved && (
        <p className="board-notice" role="status">
          The layout could not be saved to layouts.json, so changes to it are lost when the app
          restarts. The daemon log says why.
        </p>
      )}
      {resumeUnsaved && (
        <p className="board-notice" role="status">
          Flights cannot be saved for resume: flights.json could not be read. They will be saved
          once it can be.
        </p>
      )}
    </>
  );
}
