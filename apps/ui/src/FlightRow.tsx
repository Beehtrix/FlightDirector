import type { FlightInfo } from '@fd/shared';
import type { DockviewApi } from 'dockview-react';
import { type CSSProperties, useEffect, useRef, useState } from 'react';
import type { DaemonClient } from './client';
import { FLIGHT_MIME } from './dock';
import { flightLabel, flightTitle } from './layout';
import { popOut, revealFlight } from './reveal';
import {
  HOOKS_MISSING_HELP,
  HOOKS_MISSING_NOTE,
  SESSION_START_MISSING_HELP,
  SESSION_START_MISSING_NOTE,
  STATUS_LABEL,
  StatusDot,
  showsSessionStartMissing,
} from './StatusDot';
import { useBoard } from './store';

/** How long the pointer rests on a row before its actions show (#147). */
const HOVER_DELAY_MS = 100;

/** What a member's row says once its work is in the Director's (landing) branch. */
export const MERGED_NOTE = "Merged into the Director's branch";

/** What the board does for a flight's row actions. */
export interface RowHandlers {
  onRemoveWorktree: (flight: FlightInfo) => void;
  onStop: (flight: FlightInfo) => void;
  onResume: (flight: FlightInfo) => void;
  onRestart: (flight: FlightInfo) => void;
  onClose: (flight: FlightInfo) => void;
}

/** One flight in the sidebar list: click or drag to show it, plus its row actions. */
export function FlightRow({
  flight,
  api,
  client,
  overlap,
  conflict,
  ...handlers
}: {
  flight: FlightInfo;
  api: DockviewApi | null;
  client: DaemonClient;
  /** For a constellation member: files another member also edited (docs/SPEC.md). */
  overlap?: { text: string; title: string } | null;
  /** For a constellation member: branches its committed work would conflict with. */
  conflict?: { text: string; title: string } | null;
} & RowHandlers) {
  const panel = api?.getPanel(flight.id);
  const popped = useBoard((s) => s.poppedOut.includes(flight.id));
  const rowButton = useRef<HTMLButtonElement>(null);
  // The overlay shows, and its buttons take clicks, only once the pointer has rested on the row:
  // a quick click to show the flight never lands on an action it could not see yet.
  const [hovering, setHovering] = useState(false);
  const hoverTimer = useRef<ReturnType<typeof setTimeout>>(undefined);
  useEffect(() => () => clearTimeout(hoverTimer.current), []);
  const state = popped
    ? 'popped out'
    : panel
      ? panel.api.isVisible
        ? 'shown'
        : 'in a tab'
      : 'hidden';
  return (
    <li
      className={`flight-item ${flight.muted ? 'muted' : ''} ${hovering ? 'hovering' : ''}`}
      onPointerEnter={(e) => {
        if (e.pointerType === 'touch') return;
        clearTimeout(hoverTimer.current);
        hoverTimer.current = setTimeout(() => setHovering(true), HOVER_DELAY_MS);
      }}
      onPointerLeave={() => {
        clearTimeout(hoverTimer.current);
        setHovering(false);
      }}
      onKeyDown={(e) => {
        // Esc leaves the actions: focus goes back to the row, which closes the overlay.
        if (e.key !== 'Escape' || !(e.target instanceof HTMLElement)) return;
        if (!e.target.closest('.row-actions') || e.target.closest('.rename')) return;
        e.stopPropagation();
        rowButton.current?.focus();
      }}
    >
      <button
        ref={rowButton}
        type="button"
        className={`flight-row ${state === 'shown' ? 'shown' : ''} row-${flight.status}`}
        draggable
        // Beside the sidebar, so it never covers the row's actions or the next flight.
        data-tip-side="right"
        title={[
          flight.worktree ? `${flight.cwd} (worktree on ${flight.worktree.branch})` : flight.cwd,
          flight.task ? `Task: ${flight.task}` : undefined,
          flight.summary,
        ]
          .filter(Boolean)
          .join('\n')}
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
          {flight.role === 'director' && (
            <span
              className="role-badge"
              title="Leads this mission: plans the crew, starts members once you approve, merges their work, and lands it. Talk to it in its tile."
            >
              Director
            </span>
          )}
        </span>
        <span className="meta">
          {flight.exit
            ? flight.stopped
              ? 'stopped'
              : `${STATUS_LABEL[flight.status]} (code ${flight.exit.exitCode})`
            : `${STATUS_LABEL[flight.status]} · ${state}${flight.muted ? ' · muted' : ''}`}
        </span>
        {flight.hooksMissing && !flight.exit && (
          <span className="hooks-missing" title={HOOKS_MISSING_HELP}>
            {HOOKS_MISSING_NOTE}
          </span>
        )}
        {showsSessionStartMissing(flight) && (
          <span className="hooks-missing" title={SESSION_START_MISSING_HELP}>
            {SESSION_START_MISSING_NOTE}
          </span>
        )}
        {overlap && (
          <span className="overlap" title={overlap.title}>
            {overlap.text}
          </span>
        )}
        {conflict && (
          <span className="overlap" title={conflict.title}>
            {conflict.text}
          </span>
        )}
        {flight.merged && <span className="merged">{MERGED_NOTE}</span>}
      </button>
      {/* Covers the whole row once the pointer rests on it, or while Tab is in it (#147). Shown,
          it takes the pointer, so a gap between its buttons never reaches the row below, and a
          click on its empty space shows the flight as the row would. Hidden, it lets everything
          through. */}
      {/* biome-ignore lint/a11y/useKeyWithClickEvents: the row button underneath is the keyboard path */}
      {/* biome-ignore lint/a11y/noStaticElementInteractions: a click on its empty space shows the flight, as the row does */}
      <div
        className="row-actions"
        style={{ '--flight-color': flight.color } as CSSProperties}
        onClick={(e) => {
          if (e.target === e.currentTarget) rowButton.current?.click();
        }}
        // Dragging it drags the flight onto a tile, as dragging the row does.
        draggable
        onDragStart={(e) => {
          e.dataTransfer.setData(FLIGHT_MIME, flight.id);
          e.dataTransfer.effectAllowed = 'move';
        }}
      >
        <FlightRowActions flight={flight} api={api} client={client} {...handlers} />
      </div>
    </li>
  );
}

/**
 * The buttons a flight offers for its state, shared by the sidebar row and the list view so the
 * two cannot drift.
 */
export function FlightRowActions({
  flight,
  api,
  client,
  onRemoveWorktree,
  onStop,
  onResume,
  onRestart,
  onClose,
}: {
  flight: FlightInfo;
  api: DockviewApi | null;
  client: DaemonClient;
} & RowHandlers) {
  const popped = useBoard((s) => s.poppedOut.includes(flight.id));
  const [renaming, setRenaming] = useState(false);
  // A mission knows its Director and members by name, so they keep theirs.
  const inMission = useBoard(
    (s) =>
      flight.constellation !== undefined &&
      s.missions.some((m) => m.id === flight.constellation?.id),
  );
  if (renaming) {
    return <RenameForm flight={flight} client={client} onDone={() => setRenaming(false)} />;
  }
  // The ones that end or remove something come last, set apart at the row's right end.
  return (
    <>
      {!inMission && (
        <button
          type="button"
          className="row-action"
          title="Give this flight its own name; it is kept when the flight resumes"
          onClick={() => setRenaming(true)}
        >
          Rename
        </button>
      )}
      {flight.exit &&
        !flight.worktreeRemoved &&
        (flight.hasConversation && flight.sessionId ? (
          <button
            type="button"
            className="row-action"
            title="Start this flight again with its conversation (claude --resume)"
            onClick={() => onResume(flight)}
          >
            Resume
          </button>
        ) : (
          <button
            type="button"
            className="row-action"
            title="Start this flight again with the same settings and folder; it has no conversation to resume"
            onClick={() => onRestart(flight)}
          >
            Start again
          </button>
        ))}
      {!flight.exit && (
        <>
          {(flight.hooksMissing || flight.sessionStartMissing) && flight.promptPending && (
            <button
              type="button"
              className="row-action"
              title="Type this flight's launch prompt now instead of waiting for Claude's SessionStart hook. If Claude is asking whether to trust this folder, answer that first."
              onClick={() => client.sendPrompt(flight.id)}
            >
              Send first prompt
            </button>
          )}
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
        </>
      )}
      <span className="row-actions-end">
        {flight.exit ? (
          <>
            <button
              type="button"
              className="row-action"
              title="Remove this flight from the list"
              onClick={() => onClose(flight)}
            >
              Close
            </button>
            {flight.worktree && (
              <button
                type="button"
                className="row-action"
                title={`Delete the worktree folder ${flight.worktree.path} (the branch ${flight.worktree.branch} stays)`}
                onClick={() => onRemoveWorktree(flight)}
              >
                Remove worktree
              </button>
            )}
          </>
        ) : (
          <button
            type="button"
            className="row-action"
            title="End this flight. If it has a conversation, you can resume it from here or after a restart."
            onClick={() => onStop(flight)}
          >
            Stop
          </button>
        )}
      </span>
    </>
  );
}

/** Rename a flight in place. Saving an empty name goes back to the folder name. */
function RenameForm({
  flight,
  client,
  onDone,
}: {
  flight: FlightInfo;
  client: DaemonClient;
  onDone: () => void;
}) {
  const [value, setValue] = useState(flight.name ?? '');
  const input = useRef<HTMLInputElement>(null);
  useEffect(() => {
    input.current?.focus();
    input.current?.select();
  }, []);
  return (
    <form
      className="rename"
      onSubmit={(e) => {
        e.preventDefault();
        const name = value.trim();
        client.setName(flight.id, name === '' ? null : name);
        onDone();
      }}
    >
      <input
        ref={input}
        aria-label="Flight name"
        placeholder={flightTitle(flight.cwd)}
        maxLength={80}
        value={value}
        onChange={(e) => setValue(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Escape') {
            e.stopPropagation();
            onDone();
          }
        }}
      />
      <button type="submit" className="row-action">
        Save
      </button>
      <button type="button" className="row-action" onClick={onDone}>
        Cancel
      </button>
    </form>
  );
}
