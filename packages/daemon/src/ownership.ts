// File ownership in a mission (docs/SPEC.md, Flight Director, step 3): a member's edit to a file
// another member owns is refused before it happens, through the member's PreToolUse hook, with a
// reason the agent reads.
import { type FlightInfo, type HookPayload, ownerOf } from '@fd/shared';
import type { MissionRecord } from './missions.js';
import { editTarget } from './touched.js';

/** A refused edit: the file (repo-relative), who owns it, and the reason the member reads. */
export interface RefusedEdit {
  file: string;
  owner: string;
  reason: string;
}

/**
 * Whether a member's PreToolUse edit is refused: only for a member (never the Director) of a
 * known mission, editing a file in its worktree that another member owns. Null lets it through.
 */
export function refusedEdit(
  me: FlightInfo,
  payload: HookPayload,
  mission: MissionRecord | undefined,
): RefusedEdit | null {
  if (payload.hook_event_name !== 'PreToolUse' || me.role === 'director' || !mission) return null;
  if (me.constellation?.id !== mission.id) return null;
  const root = me.worktree && !me.worktreeRemoved ? me.worktree.path : me.cwd;
  const file = editTarget(root, payload);
  if (!file) return null;
  const owner = ownerOf(file, mission.owners);
  const myName = (me.name ?? '').trim().toLowerCase();
  if (!owner || owner.trim().toLowerCase() === myName) return null;
  return {
    file,
    owner,
    reason: `${owner} owns ${file} in this mission, so you cannot edit it. Ask the Flight Director with post_note if it needs changing, or leave it to ${owner}.`,
  };
}

/** The PreToolUse answer that refuses the edit (Claude Code's hook output). */
export function denyAnswer(reason: string) {
  return {
    hookSpecificOutput: {
      hookEventName: 'PreToolUse',
      permissionDecision: 'deny',
      permissionDecisionReason: reason,
    },
  };
}
