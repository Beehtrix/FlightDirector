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
    reason: `${owner} owns ${file} in this mission, so you cannot edit it. Ask the Flight Director with post_note if it needs changing: the Director is told of this refusal and of your note, and you are told here if the file is opened to you, so carry on with your other work meanwhile. Or leave it to ${owner}.`,
  };
}

const sameMember = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase();

/** Refused edits remembered per mission; older ones are forgotten. */
export const MAX_REFUSED = 200;

/**
 * The edits refused in each mission, kept in memory, so that a member can be told to retry when
 * a change of ownership opens a file it was refused.
 */
export class RefusedEdits {
  readonly #byMission = new Map<string, { member: string; file: string }[]>();

  add(missionId: string, member: string, file: string): void {
    const list = (this.#byMission.get(missionId) ?? []).filter(
      (r) => !(sameMember(r.member, member) && r.file === file),
    );
    this.#byMission.set(missionId, [...list, { member, file }].slice(-MAX_REFUSED));
  }

  /**
   * The refused files each member may edit under `owners` (nobody owns them now, or the member
   * does), by member. They are forgotten here: each is reported once.
   */
  opened(missionId: string, owners: MissionRecord['owners']): Map<string, string[]> {
    const open = new Map<string, string[]>();
    const still: { member: string; file: string }[] = [];
    for (const r of this.#byMission.get(missionId) ?? []) {
      const owner = ownerOf(r.file, owners);
      if (owner && !sameMember(owner, r.member)) still.push(r);
      else open.set(r.member, [...(open.get(r.member) ?? []), r.file]);
    }
    if (still.length > 0) this.#byMission.set(missionId, still);
    else this.#byMission.delete(missionId);
    return open;
  }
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
