import type { HotkeyAction } from '@fd/shared';

/**
 * In-app hotkeys that still run while a modal dialog is open. Neither touches the board behind
 * the dialog: the guide opens over it, and Quit asks in its own way.
 */
const OVER_A_MODAL: readonly HotkeyAction[] = ['help', 'quit'];

/**
 * Whether an in-app hotkey is left alone: while a modal dialog is open, the ones that would change
 * the board behind it (a preset, the list view, the side panel, another dialog) stand down, and
 * the keys go to the dialog instead.
 */
export function hotkeyStandsDown(action: HotkeyAction, modalOpen: boolean): boolean {
  return modalOpen && !OVER_A_MODAL.includes(action);
}
