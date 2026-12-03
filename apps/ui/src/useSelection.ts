import { useEffect, useRef, useState } from 'react';
import { keepShown, selectRange, toggleSelected } from './selection';

/** How a row changes the selection: a plain click only moves the anchor a range starts from. */
export type SelectHow = 'anchor' | 'toggle' | 'range';

/**
 * The flights selected in the flight list to act on together (selection.ts, #206). It is the
 * UI's own state and only ever holds rows that show: `order` is the flights of the list's rows
 * from top to bottom, and a flight whose row goes (closed, filtered out, its group collapsed) is
 * deselected, so the bar never reaches a flight the list does not show as selected.
 */
export function useSelection(order: readonly string[]) {
  const [selected, setSelected] = useState<ReadonlySet<string>>(new Set());
  const anchor = useRef<string | null>(null);
  // biome-ignore lint/correctness/useExhaustiveDependencies: runs when the rows change, which the joined ids say
  useEffect(() => {
    setSelected((s) => keepShown(s, order));
  }, [order.join('\n')]);
  return {
    /** The selected flights, in the list's order. */
    ids: order.filter((id) => selected.has(id)),
    has: (id: string) => selected.has(id) && order.includes(id),
    select: (id: string, how: SelectHow) => {
      if (how === 'range') {
        setSelected(new Set(selectRange(order, anchor.current, id)));
        anchor.current ??= id;
        return;
      }
      anchor.current = id;
      if (how === 'toggle') setSelected((s) => toggleSelected(s, id));
    },
    clear: () => setSelected(new Set()),
  };
}
