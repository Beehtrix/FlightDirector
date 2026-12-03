import { type DragEvent, type KeyboardEvent, useEffect, useState } from 'react';
import { type FlightListing, flightOfRow } from './flightList';
import { type DropPlace, dropPlace, stepPlace } from './flightOrder';

/** The flight whose row an event is in. */
function flightAt(target: EventTarget | null): { flightId: string; item: Element } | null {
  const item = target instanceof Element ? target.closest('.flight-item') : null;
  const flightId = flightOfRow(item?.querySelector<HTMLElement>('[data-row]')?.dataset.row ?? '');
  return item && flightId !== null ? { flightId, item } : null;
}

/**
 * Reordering the flight list (docs/SPEC.md, Layouts; #208): a row dragged over another shows a
 * line where it would land and moves there on drop, and Alt+Up and Alt+Down move the focused row
 * by one. Only while `enabled` (the list is sorted by start), and only where flightOrder.ts lets a
 * flight land. `dragged` is the flight being dragged, to a tile or within the list.
 */
export function useListReorder(
  listing: FlightListing,
  enabled: boolean,
  onMove: (flightId: string, place: DropPlace) => void,
) {
  const [dragged, setDragged] = useState<string | null>(null);
  const [dropAt, setDropAt] = useState<DropPlace | null>(null);
  const end = () => {
    setDragged(null);
    setDropAt(null);
  };
  // A row that leaves the list while it is dragged never says the drag ended. The pointer does:
  // it only moves again once the drag is over.
  useEffect(() => {
    if (dragged === null) return;
    const over = () => {
      setDragged(null);
      setDropAt(null);
    };
    window.addEventListener('pointermove', over);
    return () => window.removeEventListener('pointermove', over);
  }, [dragged]);

  const placeUnder = (e: DragEvent): DropPlace | null => {
    const over = enabled && dragged !== null ? flightAt(e.target) : null;
    if (!over || dragged === null) return null;
    const box = over.item.getBoundingClientRect();
    return dropPlace(listing, dragged, over.flightId, e.clientY > box.top + box.height / 2);
  };

  return {
    dragged,
    /** Where the line shows on a flight's row while another is dragged over it. */
    lineOn: (flightId: string): 'before' | 'after' | null =>
      dropAt?.target === flightId ? (dropAt.after ? 'after' : 'before') : null,
    /** A row says its drag began (its flight's id) or ended (null). */
    onDrag: (flightId: string | null) => (flightId === null ? end() : setDragged(flightId)),
    onDragOver: (e: DragEvent) => {
      const place = placeUnder(e);
      if (place) {
        // Taking the event is what lets the row be dropped here.
        e.preventDefault();
        e.dataTransfer.dropEffect = 'move';
      }
      setDropAt((was) =>
        was?.target === place?.target && was?.after === place?.after ? was : place,
      );
    },
    onDragLeave: (e: DragEvent) => {
      const to = e.relatedTarget;
      if (!(to instanceof Node && e.currentTarget.contains(to))) setDropAt(null);
    },
    onDrop: (e: DragEvent) => {
      const place = placeUnder(e);
      const flightId = dragged;
      end();
      if (!place || flightId === null) return;
      e.preventDefault();
      onMove(flightId, place);
    },
    /** Alt+Up and Alt+Down on a flight's row. True when the key was one of them. */
    onKeyDown: (e: KeyboardEvent): boolean => {
      const by = e.key === 'ArrowUp' ? -1 : e.key === 'ArrowDown' ? 1 : null;
      if (by === null || !e.altKey || e.ctrlKey || e.shiftKey || e.metaKey) return false;
      const flightId =
        e.target instanceof HTMLElement ? flightOfRow(e.target.dataset.row ?? '') : null;
      if (flightId === null) return false;
      e.preventDefault();
      const place = enabled ? stepPlace(listing, flightId, by) : null;
      if (place) onMove(flightId, place);
      return true;
    },
  };
}
