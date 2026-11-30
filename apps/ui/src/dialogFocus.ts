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

/**
 * Focus for a modal dialog: put the ref on its box (with tabIndex -1), and focus moves there on
 * open and back to whatever had it on close.
 */
export function useDialogFocus<T extends HTMLElement>(): RefObject<T | null> {
  const ref = useRef<T>(null);
  useEffect(() => {
    const opener = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    return focusDialog(ref.current, opener);
  }, []);
  return ref;
}
