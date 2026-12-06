import type { FlightInfo } from '@fd/shared';
import type { DockviewApi, DockviewGroupPanel } from 'dockview-react';
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { sideTile } from './dock';
import { flightLabel } from './layout';

/** The tiles a flight can be put in, top to bottom and left to right: not a mission or editor tile. */
function pickable(api: DockviewApi): { group: DockviewGroupPanel; rect: DOMRect }[] {
  return api.groups
    .filter((g) => !sideTile(g.panels.map((p) => p.id)))
    .map((group) => ({ group, rect: group.element.getBoundingClientRect() }))
    .filter(({ rect }) => rect.width > 0 && rect.height > 0)
    .sort((a, b) => a.rect.top - b.rect.top || a.rect.left - b.rect.left);
}

/**
 * Show in tile... (#260): the board numbers its tiles over a dimmed overlay, and a click or the
 * tile's number key puts the flight there. Esc, or a click outside the tiles, cancels. Dragging a
 * row to a tile still works; this is the way without a drag.
 */
export function TilePicker({
  api,
  flight,
  onPick,
  onCancel,
}: {
  api: DockviewApi;
  flight: FlightInfo;
  onPick: (group: DockviewGroupPanel) => void;
  onCancel: () => void;
}) {
  // Measured once the board has laid out (it may have just come back from the list view).
  const [tiles, setTiles] = useState<ReturnType<typeof pickable>>([]);
  useLayoutEffect(() => {
    const measure = () => setTiles(pickable(api));
    measure();
    window.addEventListener('resize', measure);
    return () => window.removeEventListener('resize', measure);
  }, [api]);
  const first = useRef<HTMLButtonElement>(null);
  const latest = useRef({ tiles, onPick, onCancel });
  latest.current = { tiles, onPick, onCancel };

  useEffect(() => {
    if (tiles.length > 0) first.current?.focus();
  }, [tiles.length]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const { tiles, onPick, onCancel } = latest.current;
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        onCancel();
        return;
      }
      const n = /^Digit([1-9])$/.exec(e.code)?.[1];
      const tile = n ? tiles[Number(n) - 1] : undefined;
      if (tile) {
        e.preventDefault();
        e.stopPropagation();
        onPick(tile.group);
      }
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, []);

  const name = flightLabel(flight);
  return (
    // A click outside the tiles cancels; the tiles' own buttons pick.
    // biome-ignore lint/a11y/noStaticElementInteractions: Esc cancels from the keyboard
    // biome-ignore lint/a11y/useKeyWithClickEvents: Esc cancels from the keyboard
    <div className="tile-picker" onClick={onCancel}>
      <p className="tile-picker-tip" role="status">
        Pick the tile for {name}: click it or press its number. Esc cancels.
      </p>
      {tiles.map(({ group, rect }, i) => (
        <button
          key={group.id}
          ref={i === 0 ? first : undefined}
          type="button"
          className="tile-picker-tile"
          style={{ left: rect.left, top: rect.top, width: rect.width, height: rect.height }}
          aria-label={`Show ${name} in tile ${i + 1}`}
          onClick={(e) => {
            e.stopPropagation();
            onPick(group);
          }}
        >
          <span className="tile-picker-number">{i + 1}</span>
        </button>
      ))}
    </div>
  );
}
