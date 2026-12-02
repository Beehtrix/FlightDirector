/**
 * An https://github.com link in terminal text, without trailing punctuation: the only links a
 * tile underlines, since Electron main opens no others.
 */
export const GITHUB_LINK = /https:\/\/github\.com\/[^\s"'<>()]*[^\s"'<>().,;:!?]/;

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
