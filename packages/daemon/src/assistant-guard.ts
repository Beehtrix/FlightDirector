// A guard on the Assistant's own flight (docs/SPEC.md, Assistant). The Assistant is a Claude Code
// session with a shell, running as the user, so it could reach the app's own files: its settings
// (which hold its level), its log, the missions. Its PreToolUse hook refuses the calls that would,
// whatever its level and whatever its own permission mode allows. This is defense in depth, not a
// wall: a shell has more spellings than a check can know. The level itself is held in the
// daemon's memory (assistant.ts), so a write that got through still changes nothing while the
// app runs.
import path from 'node:path';
import type { HookPayload } from '@fd/shared';
import { isInside } from './path-list.js';

/** The tools that write a file, by the input field that names it. */
const FILE_TOOLS: Readonly<Record<string, string>> = {
  Edit: 'file_path',
  Write: 'file_path',
  MultiEdit: 'file_path',
  NotebookEdit: 'notebook_path',
};
const SHELL_TOOLS: ReadonlySet<string> = new Set(['Bash', 'PowerShell']);

/** A path or a command with one kind of slash and in one case, for looking a folder up in it. */
const flat = (text: string) => text.replace(/\//g, '\\').replace(/\\+/g, '\\').toLowerCase();

/**
 * Why this call of the Assistant's is refused, or null. `dataDir` is the app's data folder and
 * `own` the Assistant's own folder inside it, which is all of the data it may write to.
 */
export function guardedCall(
  payload: Pick<HookPayload, 'tool_name' | 'tool_input'>,
  at: { dataDir: string; own: string },
): string | null {
  const tool = payload.tool_name ?? '';
  const input = (payload.tool_input ?? {}) as Record<string, unknown>;
  const field = Object.hasOwn(FILE_TOOLS, tool) ? FILE_TOOLS[tool] : undefined;
  if (field) {
    const file = input[field];
    if (typeof file !== 'string' || !file) return null;
    // A relative path is from its own folder, which is where it runs.
    const full = path.resolve(at.own, file);
    return isInside(full, at.dataDir) && !isInside(full, at.own)
      ? "FlightDirector's own files are not the Assistant's to change. Use your tools for the app, or tell the user what to change in Settings."
      : null;
  }
  if (SHELL_TOOLS.has(tool)) {
    const raw = typeof input.command === 'string' ? flat(input.command) : '';
    // Its own folder, by its full name, is its own: taken out before anything else is looked for.
    const command = raw.split(flat(at.own)).join('<own>');
    const names =
      command.includes(flat(at.dataDir)) ||
      // Nothing else of the Assistant's is under AppData, by any spelling of the way there.
      command.includes('appdata') ||
      // From its own folder, the folder above is the app's data.
      /(^|[\s"'=;|&(])\.\.(\\|$|[\s"';|&)])/.test(command) ||
      command.includes('<own>\\..');
    return names
      ? "A shell command that reaches FlightDirector's own files is not the Assistant's to run. Use your tools for the app, or tell the user what to change in Settings."
      : null;
  }
  return null;
}
