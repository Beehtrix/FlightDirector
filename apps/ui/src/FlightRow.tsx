import type { FlightInfo } from '@fd/shared';
import type { DockviewApi } from 'dockview-react';
import type { DaemonClient } from './client';
import { FLIGHT_MIME } from './dock';
import { flightLabel } from './layout';
import { popOut, revealFlight } from './reveal';
import { STATUS_LABEL, StatusDot } from './StatusDot';
import { useBoard } from './store';

/** One flight in the sidebar list: click or drag to show it, plus Pop out and Mute. */
export function FlightRow({
  flight,
  api,
  client,
  onRemoveWorktree,
}: {
  flight: FlightInfo;
  api: DockviewApi | null;
  client: DaemonClient;
  onRemoveWorktree: (flight: FlightInfo) => void;
}) {
  const panel = api?.getPanel(flight.id);
  const popped = useBoard((s) => s.poppedOut.includes(flight.id));
  const state = popped
    ? 'popped out'
    : panel
      ? panel.api.isVisible
        ? 'shown'
        : 'in a tab'
      : 'hidden';
  return (
    <li className={`flight-item ${flight.muted ? 'muted' : ''}`}>
      <button
        type="button"
        className={`flight-row ${state === 'shown' ? 'shown' : ''} row-${flight.status}`}
        draggable
        title={
          flight.worktree ? `${flight.cwd} (worktree on ${flight.worktree.branch})` : flight.cwd
        }
        onDragStart={(e) => {
          e.dataTransfer.setData(FLIGHT_MIME, flight.id);
          e.dataTransfer.effectAllowed = 'move';
        }}
        onClick={() => revealFlight(api, flight)}
      >
        <span className="name">
          <StatusDot status={flight.status} />
          <span className="accent" style={{ background: flight.color }} aria-hidden="true" />
          {flightLabel(flight)}
        </span>
        <span className="meta">
          {flight.exit
            ? `${STATUS_LABEL[flight.status]} (code ${flight.exit.exitCode})`
            : `${STATUS_LABEL[flight.status]} · ${state}${flight.muted ? ' · muted' : ''}`}
        </span>
      </button>
      {flight.exit && flight.worktree && (
        <span className="row-actions">
          <button
            type="button"
            className="row-action"
            title={`Delete the worktree folder ${flight.worktree.path} (the branch ${flight.worktree.branch} stays)`}
            onClick={() => onRemoveWorktree(flight)}
          >
            Remove worktree
          </button>
        </span>
      )}
      {!flight.exit && (
        <span className="row-actions">
          {!popped && (
            <button
              type="button"
              className="row-action"
              title="Open this flight in its own window"
              onClick={() => popOut(api, flight)}
            >
              Pop out
            </button>
          )}
          <button
            type="button"
            className="row-action"
            aria-pressed={flight.muted}
            title={
              flight.muted
                ? 'Turn Houston alerts back on for this flight'
                : 'No toast or tray alert for this flight'
            }
            onClick={() => client.setMuted(flight.id, !flight.muted)}
          >
            {flight.muted ? 'Unmute' : 'Mute'}
          </button>
        </span>
      )}
    </li>
  );
}
