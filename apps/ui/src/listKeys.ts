import { type FocusEvent, type KeyboardEvent, useEffect, useRef, useState } from 'react';
import { type ListRow, rowAfter, rowKeyAction } from './flightList';

/** The row an event is on: the element that carries `data-row` itself, not one inside it. */
const rowOf = (target: EventTarget | null): string | null =>
  target instanceof HTMLElement ? (target.dataset.row ?? null) : null;

/**
 * The flight list's keys (docs/SPEC.md, Layouts; #205). The rows are the elements with a
 * `data-row` key, in the order of `rows`: the arrow keys, Home, and End move focus between them
 * and open or close a group (flightList.ts), and only one row is a tab stop, the one focus was on
 * last (`tabStop`, the first row until then), so Tab passes the list in one step. When the focused
 * row leaves the list (its flight was closed), focus goes to the row that took its place.
 */
export function useListKeys(rows: readonly ListRow[], onToggle: (key: string) => void) {
  const list = useRef<HTMLUListElement>(null);
  const [chosen, setChosen] = useState<string | null>(null);
  const keys = rows.map((r) => r.key);
  const tabStop = chosen !== null && keys.includes(chosen) ? chosen : (keys[0] ?? null);
  // For `focus`, which may be called after an await, from a render that is no longer the last.
  const latestStop = useRef(tabStop);
  latestStop.current = tabStop;
  const element = (key: string | null) =>
    [...(list.current?.querySelectorAll<HTMLElement>('[data-row]') ?? [])].find(
      (el) => el.dataset.row === key,
    );

  // The row that has focus, and the rows as they were, to find the one that takes its place.
  const focused = useRef<string | null>(null);
  const before = useRef<string[]>([]);
  // biome-ignore lint/correctness/useExhaustiveDependencies: runs when the rows change, which the joined keys say
  useEffect(() => {
    const had = focused.current;
    const was = before.current;
    before.current = keys;
    // Only when focus fell to the page because its row went or moved: never taken from elsewhere.
    if (had === null || (document.activeElement && document.activeElement !== document.body)) {
      return;
    }
    focused.current = null;
    element(keys.includes(had) ? had : rowAfter(was, keys, had))?.focus();
  }, [keys.join('\n')]);

  return {
    list,
    tabStop,
    /** Move focus into the list, to its tab stop. */
    focus: () => element(latestStop.current)?.focus(),
    onFocus: (e: FocusEvent) => {
      const key = rowOf(e.target);
      if (key === null) return;
      focused.current = key;
      setChosen(key);
    },
    onBlur: (e: FocusEvent) => {
      if (rowOf(e.target) !== null) focused.current = null;
    },
    onKeyDown: (e: KeyboardEvent) => {
      const current = rowOf(e.target);
      if (current === null || e.ctrlKey || e.altKey || e.metaKey || e.shiftKey) return;
      const action = rowKeyAction(rows, current, e.key);
      if (!action) return;
      e.preventDefault();
      if ('toggle' in action) onToggle(action.toggle);
      else element(action.focus)?.focus();
    },
  };
}
