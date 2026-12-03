// Who can change the update folder (docs/SPEC.md, Updates). The installer and update.json come
// from the same folder, so the checksum only means something if nobody else can write there.
// ACLs are read with `icacls <path> /save`, which writes SDDL: SIDs and well-known abbreviations,
// the same on every Windows display language. It does not include the owner.
import { execFile } from 'node:child_process';
import { mkdtemp, readdir, readFile, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';

const run = promisify(execFile);

/**
 * SYSTEM, Administrators, CREATOR OWNER, and TrustedInstaller (which owns Program Files), which
 * may always write.
 */
const TRUSTED = new Set([
  'SY',
  'S-1-5-18',
  'BA',
  'S-1-5-32-544',
  'CO',
  'S-1-3-0',
  'S-1-5-80-956008885-3418522649-1831038044-1853292631-2271478464',
]);

/** Names for the groups that usually make a folder shared, for the message. */
const NAMES: Record<string, string> = {
  AU: 'Authenticated Users',
  BU: 'Users',
  WD: 'Everyone',
  IU: 'INTERACTIVE',
  DU: 'Domain Users',
};

/** Access mask bits for SDDL rights codes. */
const CODES: Record<string, number> = {
  CC: 0x1,
  DC: 0x2,
  LC: 0x4,
  SW: 0x8,
  RP: 0x10,
  WP: 0x20,
  DT: 0x40,
  LO: 0x80,
  CR: 0x100,
  SD: 0x10000,
  RC: 0x20000,
  WD: 0x40000,
  WO: 0x80000,
  GA: 0x10000000,
  GX: 0x20000000,
  GW: 0x40000000,
  GR: 0x80000000,
  FA: 0x1f01ff,
  FR: 0x120089,
  FW: 0x120116,
  FX: 0x1200a0,
};

/**
 * Bits that let someone add, replace, or delete files, or change the ACL: write data or add a
 * file, append or add a folder, delete a child, delete, change permissions, take ownership,
 * generic all, generic write.
 */
const WRITE = 0x2 | 0x4 | 0x40 | 0x10000 | 0x40000 | 0x80000 | 0x10000000 | 0x40000000;

/**
 * Bits on a folder above the update folder that let someone swap what is under it for a folder of
 * their own: delete a child (which also renames it), delete (rename) the folder itself, change
 * permissions, take ownership, generic all. Adding files or folders is not among them: a drive
 * root lets every user do that, and it replaces nothing that is already there.
 */
const REPLACE = 0x40 | 0x10000 | 0x40000 | 0x80000 | 0x10000000;
/** A drive or share root cannot itself be renamed or deleted. */
const REPLACE_IN_ROOT = REPLACE & ~0x10000;

/** What a DACL is read for: the update folder or a file in it, a folder above it, or its root. */
export type AclOf = 'target' | 'parent' | 'root';

const MASKS: Record<AclOf, number> = { target: WRITE, parent: REPLACE, root: REPLACE_IN_ROOT };

/**
 * Whether an SDDL rights field grants any of `mask` (any write, unless given). An unknown code
 * counts as granting it.
 */
export function grantsWrite(rights: string, mask = WRITE): boolean {
  if (/^0x[0-9a-f]+$/i.test(rights)) return (Number.parseInt(rights, 16) & mask) !== 0;
  const codes = rights.match(/.{1,2}/g) ?? [];
  return codes.some((code) => ((CODES[code] ?? mask) & mask) !== 0);
}

/**
 * The SIDs (or SDDL abbreviations) other than SYSTEM, Administrators, CREATOR OWNER, and
 * `userSid` that an SDDL DACL lets write. For the update folder and its files every allow ACE
 * counts, inherited or inherit-only, since an inherit-only ACE on a folder applies to the files in
 * it. For a folder above it (`of` 'parent' or 'root') only the rights that let someone swap what
 * is under it count, and only ACEs that apply to that folder itself: what its children inherit is
 * read from the children. Deny ACEs are ignored, so this can only err toward refusing.
 */
export function otherWriters(sddl: string, userSid: string, of: AclOf = 'target'): string[] {
  const found = new Set<string>();
  // Only the DACL: what follows it (`S:`, an integrity label on a drive root) grants nothing.
  const dacl = sddl.replace(/\)S:.*$/, ')');
  for (const [, ace] of dacl.matchAll(/\(([^)]*)\)/g)) {
    const [type = '', flags = '', rights = '', , , sid = ''] = (ace ?? '').split(';');
    if (/^(D|OD|XD)$/.test(type)) continue;
    if (TRUSTED.has(sid) || sid === userSid) continue;
    // Flags are two letters each; IO is inherit-only.
    if (of !== 'target' && /^(..)*IO/.test(flags)) continue;
    if (grantsWrite(rights, MASKS[of])) found.add(sid);
  }
  return [...found];
}

/**
 * The folders above a Windows folder, nearest first, ending with its drive or share root
 * (`D:\`, `\\server\share\`). None for a root.
 */
export function parentFolders(dir: string): string[] {
  const parents: string[] = [];
  let at = path.win32.resolve(dir);
  for (let up = path.win32.dirname(at); up !== at; up = path.win32.dirname(at)) {
    parents.push(up);
    at = up;
  }
  return parents;
}

/**
 * The SDDL from an `icacls <path> /save` file: the line after the path. For a drive or share
 * root the path line is empty, so it is the only line with text.
 */
export function savedSddl(saved: string): string | null {
  const lines = saved
    .replace(/^\uFEFF/, '')
    .split(/\r?\n/)
    .filter((line) => line.trim() !== '');
  const sddl = lines.length <= 2 ? lines.at(-1)?.trim() : undefined;
  return sddl?.startsWith('D:') ? sddl : null;
}

/** The SID in `whoami /user /fo csv /nh` output. */
export function whoamiSid(output: string): string | null {
  return output.match(/"(S-1-[\d-]+)"/)?.[1] ?? null;
}

/** A readable name for a SID or SDDL abbreviation. */
export function writerName(sid: string): string {
  return NAMES[sid] ?? sid;
}

const system32 = (exe: string) =>
  path.join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', exe);

/** The current user's SID, from `whoami /user`, or null if it cannot be read. */
async function currentUserSid(): Promise<string | null> {
  const { stdout } = await run(system32('whoami.exe'), ['/user', '/fo', 'csv', '/nh'], {
    windowsHide: true,
  });
  return whoamiSid(stdout);
}

/**
 * Makes `dir` private: drops its own grants and the ones it inherits (without copying them),
 * grants full control to the current user, SYSTEM, and Administrators by SID (so it works in every
 * display language) for the folder and everything in it, and resets what is already inside to
 * inherit only that. `pnpm package` runs it on the builds folder; the app never does. Throws if
 * icacls fails.
 */
export async function makePrivate(dir: string): Promise<void> {
  const userSid = await currentUserSid();
  if (!userSid) throw new Error('Could not read the current user SID.');
  const icacls = system32('icacls.exe');
  const grants = [userSid, 'S-1-5-18', 'S-1-5-32-544'].map((sid) => `*${sid}:(OI)(CI)F`);
  // /reset leaves only inherited grants, which /inheritance:r then drops.
  await run(icacls, [dir, '/reset'], { windowsHide: true });
  await run(icacls, [dir, '/inheritance:r', '/grant:r', ...grants], { windowsHide: true });
  if ((await readdir(dir)).length > 0) {
    await run(icacls, [path.join(dir, '*'), '/reset', '/T', '/Q'], {
      windowsHide: true,
      maxBuffer: 16 * 1024 * 1024,
    });
  }
}

/**
 * Why the update in `dir` must not run because other users can change it, or null if only this
 * user, SYSTEM, and Administrators can: the folder, any of `files` in it, and (unless `parents` is
 * false) each folder above it up to the drive or share root, where someone who can rename or
 * replace a folder can put one of their own in the update folder's place. If the check itself
 * fails, that is the reason: it fails closed.
 */
export async function sharedFolderReason(
  dir: string,
  files: string[],
  { parents = true }: { parents?: boolean } = {},
): Promise<string | null> {
  let tmp: string | null = null;
  try {
    const userSid = await currentUserSid();
    if (!userSid) return 'Could not check who can change the update folder.';
    tmp = await mkdtemp(path.join(os.tmpdir(), 'FlightDirector acl '));
    let saved = 0;
    /** Who else can write `target`, by name; null if its ACL cannot be read. */
    const writersOf = async (target: string, of: AclOf): Promise<string[] | null> => {
      const out = path.join(tmp ?? '', `${saved++}.txt`);
      await run(system32('icacls.exe'), [target, '/save', out], { windowsHide: true });
      const sddl = savedSddl((await readFile(out)).toString('utf16le'));
      return sddl ? otherWriters(sddl, userSid, of).map(writerName) : null;
    };
    const writers = new Set<string>();
    for (const target of [dir, ...files.map((f) => path.join(dir, f))]) {
      const found = await writersOf(target, 'target');
      if (!found) return 'Could not check who can change the update folder.';
      for (const name of found) writers.add(name);
    }
    if (writers.size > 0) {
      return (
        `Other users of this PC can change the update folder (${[...writers].join(', ')}), so ` +
        'FlightDirector will not install from it. Make the folder private, so only you, SYSTEM, ' +
        'and Administrators can change it, or choose another folder.'
      );
    }
    // Every folder above is read, and the highest one at fault is named: making that one private
    // usually makes the ones under it private too, since they inherit from it.
    const above = parents ? parentFolders(dir) : [];
    let reason: string | null = null;
    for (const [i, parent] of above.entries()) {
      const found = await writersOf(parent, i === above.length - 1 ? 'root' : 'parent');
      if (!found) return 'Could not check who can change the folders above the update folder.';
      if (found.length === 0) continue;
      reason =
        `Other users of this PC can rename or replace ${parent}, a folder above the update ` +
        `folder (${found.join(', ')}), so FlightDirector will not install from it. Make that ` +
        'folder private, so only you, SYSTEM, and Administrators can change it, or choose a ' +
        'folder inside your own user folder.';
    }
    return reason;
  } catch (err) {
    return `Could not check who can change the update folder: ${String(err)}`;
  } finally {
    if (tmp) await rm(tmp, { recursive: true, force: true }).catch(() => {});
  }
}
