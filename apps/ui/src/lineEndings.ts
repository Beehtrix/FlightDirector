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
