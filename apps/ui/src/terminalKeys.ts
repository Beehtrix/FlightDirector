/**
 * An https://github.com link in terminal text, without trailing punctuation: the only links a
 * tile underlines, since Electron main opens no others.
 */
export const GITHUB_LINK = /https:\/\/github\.com\/[^\s"'<>()]*[^\s"'<>().,;:!?]/;

/** Control characters a paste may not carry: all of C0 but tab and line breaks, DEL, and C1. */
const PASTE_CONTROLS = /[\p{Cc}]/gu;
const PASTE_KEEPS = /[\t\n\r]/;

/**
 * Clipboard text as a tile pastes it: without escape and other control characters, so a hidden
 * `ESC[201~` cannot end the bracketed paste early and send the rest to Claude as typed keys
 * (Enter, Shift+Tab), as other terminals also strip them.
 */
export function pasteText(text: string): string {
  return text.replace(PASTE_CONTROLS, (c) => (PASTE_KEEPS.test(c) ? c : ''));
}

/** The parts of a keyboard event the terminal's key handler looks at. */
export interface KeyEventLike {
  type: string;
  key: string;
  ctrlKey: boolean;
  shiftKey: boolean;
  altKey: boolean;
  metaKey: boolean;
}

/**
 * What a key press in a tile does with the clipboard: 'copy' the selection, 'paste' clipboard
 * text, or 'send' the key to Claude as usual. Ctrl+C (or Ctrl+Shift+C) copies only while text is
 * selected, like Windows Terminal; with nothing selected it still interrupts Claude. Ctrl+Shift+V
 * pastes text. Ctrl+V goes to Claude, which reads it to paste images.
 */
export function clipboardAction(e: KeyEventLike, hasSelection: boolean): 'copy' | 'paste' | 'send' {
  if (e.type !== 'keydown' || !e.ctrlKey || e.altKey || e.metaKey) return 'send';
  const key = e.key.toLowerCase();
  if (key === 'c' && hasSelection) return 'copy';
  if (key === 'v' && e.shiftKey) return 'paste';
  return 'send';
}

/**
 * Dropped files' paths as typed into a terminal, as Windows Terminal does: one after another,
 * each in double quotes when it holds a space or a character a shell reads (#302).
 */
export function droppedPaths(paths: readonly string[]): string {
  return paths
    .filter((p) => p !== '')
    .map((p) => (/[\s&()^;,'`!%=]/.test(p) ? `"${p}"` : p))
    .join(' ');
}
