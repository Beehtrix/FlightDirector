// The files each flight edits (docs/SPEC.md, Constellation, step 2), read from its PostToolUse
// hooks. No git runs and no file reads: only the path the edit tool reports.
import path from 'node:path';
import { type HookPayload, MAX_TOUCHED } from '@fd/shared';

/** The tools that write a file, and where each puts its path. */
export const EDIT_TOOLS = new Set(['Edit', 'MultiEdit', 'Write', 'NotebookEdit']);

/**
 * The file an edit tool call writes (any hook event that carries the call: PreToolUse before it,
 * PostToolUse after), relative to `root` (the flight's worktree, or its folder) and '/'-separated,
 * or null when the call is not an edit or the file is outside `root`.
 */
export function editTarget(root: string, payload: HookPayload): string | null {
  if (!EDIT_TOOLS.has(payload.tool_name ?? '')) return null;
  const reported = payload.tool_input?.file_path ?? payload.tool_input?.notebook_path;
  if (!reported) return null;
  const rel = path.relative(root, path.resolve(root, reported));
  const outside = rel === '..' || rel.startsWith(`..${path.sep}`);
  if (!rel || outside || path.isAbsolute(rel)) return null;
  return rel.split(path.sep).join('/');
}

/** The file an edit tool wrote, from its PostToolUse hook (see editTarget). */
export function touchedFile(root: string, payload: HookPayload): string | null {
  return payload.hook_event_name === 'PostToolUse' ? editTarget(root, payload) : null;
}

/**
 * `list` with `file` added at the end, or null when it is already there (ignoring case, as
 * Windows does) or the list is full.
 */
export function addTouched(list: readonly string[], file: string): string[] | null {
  const key = file.toLowerCase();
  if (list.some((f) => f.toLowerCase() === key) || list.length >= MAX_TOUCHED) return null;
  return [...list, file];
}
