import type { GitPanelState } from '@fd/shared';
import { type PointerEvent as ReactPointerEvent, useState } from 'react';
import { type GitApi, GitPanel, type OpenDiff } from './GitPanel';
import { flightTitle } from './layout';
import { useBoard } from './store';

export const GIT_PANEL_DEFAULT: GitPanelState = { open: true, width: 360 };
const GIT_PANEL_MIN = 220;

/** The git panel's frame on the right: a resize handle, a header, and the panel itself. */
export function GitAside({
  state,
  onChange,
  flightId,
  git,
  onOpenDiff,
}: {
  state: GitPanelState;
  onChange: (next: GitPanelState) => void;
  flightId: string | null;
  git: GitApi;
  onOpenDiff: OpenDiff;
}) {
  const flight = useBoard((s) => s.flights.find((f) => f.id === flightId) ?? null);

  // Drag the left edge to resize; the width is saved when the drag ends.
  const [dragWidth, setDragWidth] = useState<number | null>(null);
  const startResize = (e: ReactPointerEvent<HTMLDivElement>) => {
    e.preventDefault();
    const startX = e.clientX;
    const startWidth = state.width;
    const clamp = (w: number) =>
      Math.round(Math.max(GIT_PANEL_MIN, Math.min(w, window.innerWidth * 0.6)));
    let width = startWidth;
    const move = (ev: PointerEvent) => {
      width = clamp(startWidth + (startX - ev.clientX));
      setDragWidth(width);
    };
    const up = () => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
      setDragWidth(null);
      onChange({ ...state, width });
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
  };

  return (
    <aside className="git-panel" style={{ width: dragWidth ?? state.width }} aria-label="Git">
      <div
        className={`git-resize ${dragWidth !== null ? 'dragging' : ''}`}
        onPointerDown={startResize}
        // A mouse affordance; the panel's width has no keyboard control yet.
        aria-hidden="true"
      />
      <div className="git-head">
        <span>Git</span>
        <span className="flight">{flight ? flightTitle(flight.cwd) : ''}</span>
      </div>
      <div className="git-body">
        <GitPanel flightId={flightId} git={git} onOpenDiff={onOpenDiff} />
      </div>
    </aside>
  );
}
