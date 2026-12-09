// What the Assistant may do by itself in Limited (docs/SPEC.md, Assistant): decided here from the
// request and the user's settings alone, never from anything the Assistant says. A request past a
// limit is not refused: it is put to the user as an "Assistant asks" card (assistant-asks.ts).
// Pure, so each limit has a test that fails if it is removed.
import path from 'node:path';
import type { FlightStatus, PERMISSION_MODES } from '@fd/shared';
import { PROMPTABLE } from './flights.js';
import { samePath } from './path-list.js';

export type PermissionMode = (typeof PERMISSION_MODES)[number];

/** The permission modes from the one that asks most to the one that asks least. */
export const MODE_RANK: Record<PermissionMode, number> = {
  plan: 0,
  manual: 1,
  acceptEdits: 2,
  auto: 3,
};

/**
 * Whether the Assistant needs the user for a permission mode. Leaving it unset is always fine
 * (the user's own default applies), and so is plan, which changes nothing. Any other mode is fine
 * only when the user's default for that kind of start (missions have one in Settings; flights
 * have none) is at least as loose.
 */
export function modeNeedsUser(
  mode: PermissionMode | undefined,
  userDefault: PermissionMode | undefined,
): boolean {
  if (mode === undefined || mode === 'plan') return false;
  return userDefault === undefined || MODE_RANK[mode] > MODE_RANK[userDefault];
}

/**
 * Why a folder needs the user, or null: a whole drive (`C:\`), a whole share (`\\host\share`),
 * the filesystem root, or the user's home folder itself. A flight there could reach everything
 * the user has. Folders inside the home folder are where repos live, and are fine.
 */
export function riskyFolder(folder: string, home: string): string | null {
  // A bare drive letter means that drive's current folder to Windows; here it means the drive.
  if (/^[A-Za-z]:$/.test(folder.trim())) return `${folder} is a whole drive`;
  const resolved = path.resolve(folder);
  if (samePath(resolved, path.parse(resolved).root)) {
    return `${folder} is a whole drive`;
  }
  if (samePath(resolved, home)) return `${folder} is your home folder`;
  return null;
}

/** Why a flight the Assistant wants to start needs the user; empty when it is within its limits. */
export function launchNeedsUser(
  row: {
    folder: string;
    mode?: PermissionMode | undefined;
    addDirs?: readonly string[] | undefined;
  },
  home: string,
): string[] {
  const reasons: string[] = [];
  if (modeNeedsUser(row.mode, undefined)) {
    reasons.push(
      `the permission mode ${row.mode} lets it do more without asking than your own default`,
    );
  }
  for (const folder of [row.folder, ...(row.addDirs ?? [])]) {
    const risky = riskyFolder(folder, home);
    if (risky) reasons.push(risky);
  }
  return reasons;
}

/** The same for a mission: its mode against the user's mission default, and its repo. */
export function missionNeedsUser(
  req: { repo: string; mode?: PermissionMode | undefined },
  userDefault: PermissionMode | undefined,
  home: string,
): string[] {
  const reasons: string[] = [];
  if (modeNeedsUser(req.mode, userDefault)) {
    reasons.push(
      `the permission mode ${req.mode} lets the crew do more without asking than your mission default`,
    );
  }
  const risky = riskyFolder(req.repo, home);
  if (risky) reasons.push(risky);
  return reasons;
}

/**
 * Why the Assistant may not type this text into a flight in that status, or null. Only a flight
 * waiting for its next prompt takes one: in a flight that needs you, the text could answer a
 * permission prompt or a question. And never text Claude Code would not read as a prompt: `/`
 * starts a command (`/permissions` changes the flight's own limits), `!` runs a shell command,
 * and `#` writes to its memory.
 */
export function promptRefusal(text: string, status: FlightStatus, exited: boolean): string | null {
  if (exited) return 'that flight has ended';
  if (!PROMPTABLE.includes(status)) {
    return status === 'needs-you'
      ? 'that flight is waiting on the user (a permission or a question), and only they answer it'
      : `that flight is ${status}; a prompt can be typed once it is idle or done`;
  }
  const first = text.trimStart()[0];
  if (first === '/' || first === '!' || first === '#') {
    return `a prompt may not start with ${first}: Claude Code would read it as a command, not as a prompt`;
  }
  return null;
}
