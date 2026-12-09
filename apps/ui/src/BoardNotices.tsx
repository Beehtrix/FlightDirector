// The notices across the top of the board (#304): the daemon connection lost, an error the daemon
// carried on from, and layouts or flights that cannot be saved.
import { assistantEnabled } from '@fd/shared';
import { daemonErrorNotice } from './daemonError';
import { confirmUnsaved, useBoard } from './store';

export function BoardNotices({
  onReconnect,
  onAssistantNoted,
  onSettings,
}: {
  onReconnect: () => void;
  /** The user has read that the Assistant is on: the note is not shown again. */
  onAssistantNoted: () => void;
  /** Open Settings at the Assistant. */
  onSettings: () => void;
}) {
  // Said once, to new installs and to existing users after the update that brought it.
  const assistantNote = useBoard(
    (s) => assistantEnabled(s.settings) && s.layouts.assistantNoted !== true,
  );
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
      {assistantNote && (
        <p className="board-notice board-assistant-note" role="status">
          <span>
            The Assistant is on: an agent you can ask about everything running here. Click its row
            at the top of the flight list to talk to it (the first time, Claude Code asks whether to
            trust its folder). You can turn it off in Settings, Assistant.
          </span>
          <button type="button" title="Open Settings at the Assistant" onClick={onSettings}>
            Settings
          </button>
          <button type="button" title="Hide this note for good" onClick={onAssistantNoted}>
            Got it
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
