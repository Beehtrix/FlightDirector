// The Files view editor's decisions about the file on disk (docs/SPEC.md, Files view): when to
// follow it, when to raise a conflict, and which hash a save is checked against. Pure, so they
// are tested without Monaco.
import type { FileRead } from '@fd/shared';

/**
 * The file as last read from or saved to disk: what the editor's changes are measured against.
 * `text` is as the editor holds it, so an unedited file always matches it.
 */
export interface Base {
  text: string;
  hash: string;
}

/**
 * What to do with a new read of the file: set up the editor (first read), nothing (unchanged on
 * disk), follow the disk (no unsaved changes), or raise a conflict (unsaved changes to keep).
 */
export function onDiskRead(
  base: Base | null,
  editorText: string | undefined,
  diskHash: string,
): 'init' | 'unchanged' | 'follow' | 'conflict' {
  if (!base) return 'init';
  if (diskHash === base.hash) return 'unchanged';
  return editorText === base.text ? 'follow' : 'conflict';
}

/**
 * Where a failed read is reported. Before the file was ever read there is nothing to show, so the
 * message takes the editor's place. Once it is open, the message goes in the bar above it: the
 * document and any unsaved changes stay on screen (Claude may have deleted or moved the file).
 */
export function readFailurePlace(base: Base | null): 'instead' | 'bar' {
  return base ? 'bar' : 'instead';
}

/**
 * The hash a save is checked against. Normally the base, so a save is refused if the file changed
 * on disk since. To overwrite deliberately, the hash of the file read just before saving.
 */
export function saveHash(base: Base, overwrite: boolean, diskNow: FileRead | null): string {
  if (overwrite && diskNow && 'text' in diskNow && diskNow.hash) return diskNow.hash;
  return base.hash;
}
