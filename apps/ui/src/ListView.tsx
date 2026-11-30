import type { FlightInfo } from '@fd/shared';
import type { DaemonClient } from './client';
import { rankFlights } from './fuzzy';
import { flightLabel } from './layout';
import { HOOKS_MISSING_HELP, HOOKS_MISSING_NOTE, STATUS_LABEL, StatusDot } from './StatusDot';
import { useBoard } from './store';
import { relativeTime, useNow } from './time';

/** The board as a compact table, no live terminals: for scanning many flights at once. */
export function ListView({
  client,
  onOpen,
}: {
  client: DaemonClient;
  onOpen: (flight: FlightInfo) => void;
}) {
  const flights = useBoard((s) => s.flights);
  const rows = rankFlights(flights, '');
  // "Since" must advance while no flight changes.
  const now = useNow(30_000);

  if (rows.length === 0) {
    return (
      <p className="empty">
        No flights yet. Click + Flight to start one in a folder, or Launch for several.
      </p>
    );
  }
  return (
    <div className="list-view">
      <table>
        <thead>
          <tr>
            <th>Flight</th>
            <th>Status</th>
            <th>Since</th>
            <th>Folder</th>
            <th>
              <span className="sr-only">Actions</span>
            </th>
          </tr>
        </thead>
        <tbody>
          {rows.map((f) => (
            <tr key={f.id} className={`row-${f.status}`}>
              <td>
                <button type="button" className="list-name" onClick={() => onOpen(f)}>
                  <StatusDot status={f.status} />
                  <span className="accent" style={{ background: f.color }} aria-hidden="true" />
                  {flightLabel(f)}
                </button>
              </td>
              <td>
                {STATUS_LABEL[f.status]}
                {f.muted && <span className="muted-tag">muted</span>}
                {f.status === 'needs-you' && f.notice && <div className="notice">{f.notice}</div>}
                {f.hooksMissing && !f.exit && (
                  <div className="hooks-missing" title={HOOKS_MISSING_HELP}>
                    {HOOKS_MISSING_NOTE}
                  </div>
                )}
                {(f.status === 'done' || f.status === 'idle') && f.summary && (
                  <div className="summary">{f.summary}</div>
                )}
              </td>
              <td className="since">{relativeTime(f.statusSince, now)}</td>
              <td className="folder" title={f.cwd}>
                {f.cwd}
              </td>
              <td className="actions">
                <button type="button" onClick={() => onOpen(f)}>
                  Open
                </button>
                {!f.exit && (
                  <button
                    type="button"
                    aria-pressed={f.muted}
                    onClick={() => client.setMuted(f.id, !f.muted)}
                  >
                    {f.muted ? 'Unmute' : 'Mute'}
                  </button>
                )}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
