/**
 * Whether text mixes line endings (CRLF, LF, and lone CR). Monaco keeps a file's one line ending,
 * but turns a mix into a single style, so saving such a file would rewrite every line.
 */
export function mixedLineEndings(text: string): boolean {
  const crlf = text.includes('\r\n');
  const lf = /(?:^|[^\r])\n/.test(text);
  const cr = /\r(?!\n)/.test(text);
  return Number(crlf) + Number(lf) + Number(cr) > 1;
}

/**
 * Why a file opens read-only in the editor, or null: saving would change bytes the user did not
 * edit (every character a file that is not UTF-8 holds, or every line ending of a file that mixes
 * them).
 */
export function lockReason(text: string, notUtf8?: boolean): string | null {
  if (notUtf8) {
    return 'Read-only: this file is not UTF-8 text, and saving would replace its other characters.';
  }
  if (mixedLineEndings(text)) {
    return 'Read-only: this file mixes line endings, and saving would rewrite them all.';
  }
  return null;
}
