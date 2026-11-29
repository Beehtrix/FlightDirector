import type { GitPanelState } from '@fd/shared';
import { type PointerEvent as ReactPointerEvent, useState } from 'react';
import { FilesPanel, type OpenFile } from './FilesPanel';
import { type GitApi, GitPanel, type OpenDiff } from './GitPanel';
import { flightTitle } from './layout';
import { useBoard } from './store';

export const SIDE_PANEL_DEFAULT: GitPanelState = { open: true, width: 360, view: 'git' };
const SIDE_PANEL_MIN = 220;

/**
 * The right panel: a Files | Git switch over the focused flight's folder tree or git panel, with
 * a resize handle on its left edge.
 */
export function SidePanel({
  state,
  onChange,
  flightId,
  git,
  onOpenDiff,
  onOpenFile,
}: {
  state: GitPanelState;
  onChange: (next: GitPanelState) => void;
  flightId: string | null;
  git: GitApi;
  onOpenDiff: OpenDiff;
  onOpenFile: OpenFile;
}) {
  const flight = useBoard((s) => s.flights.find((f) => f.id === flightId) ?? null);
  const view = state.view ?? 'git';

  // Drag the left edge to resize; the width is saved when the drag ends.
  const [dragWidth, setDragWidth] = useState<number | null>(null);
  const startResize = (e: ReactPointerEvent<HTMLDivElement>) => {
    e.preventDefault();
    const startX = e.clientX;
    const startWidth = state.width;
    const clamp = (w: number) =>
      Math.round(Math.max(SIDE_PANEL_MIN, Math.min(w, window.innerWidth * 0.6)));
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
    <aside
      className="git-panel"
      style={{ width: dragWidth ?? state.width }}
      aria-label={view === 'files' ? 'Files' : 'Git'}
    >
      <div
        className={`git-resize ${dragWidth !== null ? 'dragging' : ''}`}
        onPointerDown={startResize}
        // A mouse affordance; the panel's width has no keyboard control yet.
        aria-hidden="true"
      />
      <div className="git-head">
        <div className="panel-tabs" role="tablist" aria-label="Panel view">
          {(['files', 'git'] as const).map((v) => (
            <button
              key={v}
              type="button"
              role="tab"
              aria-selected={view === v}
              className={view === v ? 'on' : ''}
              onClick={() => onChange({ ...state, view: v })}
            >
              {v === 'files' ? 'Files' : 'Git'}
            </button>
          ))}
        </div>
        <span className="flight">{flight ? flightTitle(flight.cwd) : ''}</span>
      </div>
      <div className="git-body">
        {view === 'files' ? (
          <FilesPanel flightId={flightId} git={git} onOpenFile={onOpenFile} />
        ) : (
          <GitPanel flightId={flightId} git={git} onOpenDiff={onOpenDiff} />
        )}
      </div>
    </aside>
  );
}
