// The one monospace font of the terminals and the Monaco editors, and the editors' live font size
// (the terminal font size setting applies to both).
import { terminalFontSize } from '@fd/shared';
import { type RefObject, useEffect } from 'react';
import { useBoard } from './store';

/** The font stack of every terminal and editor. */
export const EDITOR_FONT = '"Cascadia Mono", Consolas, monospace';

/** The font size setting as it is now, for an editor or terminal being made. */
export const currentFontSize = (): number => terminalFontSize(useBoard.getState().settings);

/** Keeps a Monaco editor's font size on the setting as it changes. */
export function useEditorFontSize(
  editor: RefObject<{ updateOptions(options: { fontSize: number }): void } | null>,
): void {
  const fontSize = useBoard((s) => terminalFontSize(s.settings));
  useEffect(() => {
    editor.current?.updateOptions({ fontSize });
  }, [editor, fontSize]);
}
