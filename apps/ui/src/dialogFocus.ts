import { type RefObject, useEffect, useRef } from 'react';

/** The parts of a DOM element that moving focus needs. */
export interface Focusable {
  focus(): void;
  isConnected: boolean;
}

/**
 * Move focus into `dialog`, so its Esc handler works at once. Returns a function that gives focus
 * back to `opener`, the element focused before, if it is still on the page.
 */
export function focusDialog(dialog: Focusable | null, opener: Focusable | null): () => void {
  dialog?.focus();
  return () => {
    if (opener?.isConnected) opener.focus();
  };
}

/** What Tab can reach in a dialog, in order. */
const TAB_STOPS =
  'button:not(:disabled), input:not(:disabled), select:not(:disabled), textarea:not(:disabled), summary, [href], [tabindex]:not([tabindex="-1"])';

/**
 * Where Tab (or Shift+Tab) goes from `active` so focus never leaves a dialog: around from its
 * last stop to its first, and into it from anywhere that is not one of its stops (the dialog's
 * own box, focused on open). Null leaves the move to the browser.
 */
export function wrapTab<T>(stops: readonly T[], active: T | null, shift: boolean): T | null {
  const first = stops[0];
  const last = stops.at(-1);
  if (first === undefined || last === undefined) return null;
  if (active === null || !stops.includes(active)) return shift ? last : first;
  if (!shift && active === last) return first;
  if (shift && active === first) return last;
  return null;
}

/**
 * Focus for a modal dialog: put the ref on its box (with tabIndex -1). Focus moves there on open
 * and back to whatever had it on close, and Tab stays inside it meanwhile, so it never reaches
 * the board (or a terminal) behind the backdrop.
 */
export function useDialogFocus<T extends HTMLElement>(): RefObject<T | null> {
  const ref = useRef<T>(null);
  useEffect(() => {
    const el = ref.current;
    const opener = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Tab' || !el) return;
      const stops = [...el.querySelectorAll<HTMLElement>(TAB_STOPS)].filter(
        (stop) => stop.getClientRects().length > 0,
      );
      const active = document.activeElement instanceof HTMLElement ? document.activeElement : null;
      const to = wrapTab(stops, active, e.shiftKey);
      // With nothing to move to, focus stays on the dialog's box.
      if (to || stops.length === 0) e.preventDefault();
      to?.focus();
    };
    el?.addEventListener('keydown', onKey);
    const restore = focusDialog(el, opener);
    return () => {
      el?.removeEventListener('keydown', onKey);
      restore();
    };
  }, []);
  return ref;
}
