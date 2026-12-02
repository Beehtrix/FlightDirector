import type { GitPanelState } from '@fd/shared';
import { type PointerEvent as ReactPointerEvent, useState } from 'react';
import { FilesPanel, type OpenFile } from './FilesPanel';
import { type GitApi, GitPanel, type OpenDiff } from './GitPanel';
import { flightLabel } from './layout';
import { useBoard } from './store';

export const SIDE_PANEL_DEFAULT: GitPanelState = { open: true, width: 360, view: 'git' };
const SIDE_PANEL_MIN = 220;

/** The widest the panel may get: 60% of the window. */
function maxWidth(): number {
  return Math.round(window.innerWidth * 0.6);
}

function clampWidth(w: number): number {
  return Math.round(Math.max(SIDE_PANEL_MIN, Math.min(w, maxWidth())));
}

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
    let width = startWidth;
    const move = (ev: PointerEvent) => {
      width = clampWidth(startWidth + (startX - ev.clientX));
      setDragWidth(width);
    };
    // pointercancel too (the window lost the pointer mid-drag), or the listeners would stay and
    // the panel would keep following the mouse.
    const up = () => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
      window.removeEventListener('pointercancel', up);
      setDragWidth(null);
      onChange({ ...state, width });
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
    window.addEventListener('pointercancel', up);
  };

  return (
    <aside
      className="git-panel"
      style={{ width: dragWidth ?? state.width }}
      aria-label={view === 'files' ? 'Files' : 'Git'}
    >
      {/* biome-ignore lint/a11y/useSemanticElements: a focusable window splitter has no native element; an hr cannot take focus or keys */}
      <div
        className={`git-resize ${dragWidth !== null ? 'dragging' : ''}`}
        onPointerDown={startResize}
        role="separator"
        aria-orientation="vertical"
        aria-label="Side panel width"
        aria-valuemin={SIDE_PANEL_MIN}
        aria-valuemax={maxWidth()}
        aria-valuenow={dragWidth ?? state.width}
        tabIndex={0}
        onKeyDown={(e) => {
          // The handle is on the panel's left edge, so Left widens the panel and Right narrows it.
          const step = e.shiftKey ? 80 : 20;
          const next =
            e.key === 'ArrowLeft'
              ? state.width + step
              : e.key === 'ArrowRight'
                ? state.width - step
                : e.key === 'Home'
                  ? SIDE_PANEL_MIN
                  : e.key === 'End'
                    ? maxWidth()
                    : null;
          if (next === null) return;
          e.preventDefault();
          onChange({ ...state, width: clampWidth(next) });
        }}
      />
      <div className="git-head">
        <div className="panel-tabs" role="tablist" aria-label="Panel view">
          {(['files', 'git'] as const).map((v) => (
            <button
              key={v}
              type="button"
              role="tab"
              aria-selected={view === v}
              title={
                v === 'files'
                  ? "The focused flight's folder as a tree, with a simple editor"
                  : "The focused flight's branch, changes, and commits"
              }
              className={view === v ? 'on' : ''}
              onClick={() => onChange({ ...state, view: v })}
            >
              {v === 'files' ? 'Files' : 'Git'}
            </button>
          ))}
        </div>
        <span className="flight">{flight ? flightLabel(flight) : ''}</span>
      </div>
      <div className="git-body">
        {view === 'files' ? (
          <FilesPanel flightId={flightId} git={git} onOpenFile={onOpenFile} />
        ) : (
          // Keyed by flight, so another flight's repo never shows while this one's loads.
          <GitPanel key={flightId} flightId={flightId} git={git} onOpenDiff={onOpenDiff} />
        )}
      </div>
    </aside>
  );
}
