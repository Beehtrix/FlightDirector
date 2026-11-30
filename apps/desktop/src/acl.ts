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

/** SYSTEM, Administrators, and CREATOR OWNER, which may always write. */
const TRUSTED = new Set(['SY', 'S-1-5-18', 'BA', 'S-1-5-32-544', 'CO', 'S-1-3-0']);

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

/** Whether an SDDL rights field grants any write. An unknown code counts as a write. */
export function grantsWrite(rights: string): boolean {
  if (/^0x[0-9a-f]+$/i.test(rights)) return (Number.parseInt(rights, 16) & WRITE) !== 0;
  const codes = rights.match(/.{1,2}/g) ?? [];
  return codes.some((code) => ((CODES[code] ?? WRITE) & WRITE) !== 0);
}

/**
 * The SIDs (or SDDL abbreviations) other than SYSTEM, Administrators, CREATOR OWNER, and
 * `userSid` that an SDDL DACL lets write. Every allow ACE counts, inherited or inherit-only, since
 * an inherit-only ACE on a folder applies to the files in it. Deny ACEs are ignored, so this can
 * only err toward refusing.
 */
export function otherWriters(sddl: string, userSid: string): string[] {
  const found = new Set<string>();
  for (const [, ace] of sddl.matchAll(/\(([^)]*)\)/g)) {
    const [type = '', , rights = '', , , sid = ''] = (ace ?? '').split(';');
    if (/^(D|OD|XD)$/.test(type)) continue;
    if (TRUSTED.has(sid) || sid === userSid) continue;
    if (grantsWrite(rights)) found.add(sid);
  }
  return [...found];
}

/** The SDDL from an `icacls <path> /save` file: the line after the path. */
export function savedSddl(saved: string): string | null {
  const lines = saved
    .replace(/^\uFEFF/, '')
    .split(/\r?\n/)
    .filter((line) => line.trim() !== '');
  const sddl = lines[1]?.trim();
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
 * Why the update in `dir` must not run because other users can change it (the folder, or any of
 * `files` in it), or null if only this user, SYSTEM, and Administrators can. If the check itself
 * fails, that is the reason: it fails closed.
 */
export async function sharedFolderReason(dir: string, files: string[]): Promise<string | null> {
  let tmp: string | null = null;
  try {
    const userSid = await currentUserSid();
    if (!userSid) return 'Could not check who can change the update folder.';
    tmp = await mkdtemp(path.join(os.tmpdir(), 'FlightDirector acl '));
    const writers = new Set<string>();
    const targets = [dir, ...files.map((f) => path.join(dir, f))];
    for (const [i, target] of targets.entries()) {
      const out = path.join(tmp, `${i}.txt`);
      await run(system32('icacls.exe'), [target, '/save', out], { windowsHide: true });
      const sddl = savedSddl((await readFile(out)).toString('utf16le'));
      if (!sddl) return 'Could not check who can change the update folder.';
      for (const sid of otherWriters(sddl, userSid)) writers.add(writerName(sid));
    }
    if (writers.size === 0) return null;
    return (
      `Other users of this PC can change the update folder (${[...writers].join(', ')}), so ` +
      'FlightDirector will not install from it. Make the folder private, so only you, SYSTEM, ' +
      'and Administrators can change it, or choose another folder.'
    );
  } catch (err) {
    return `Could not check who can change the update folder: ${String(err)}`;
  } finally {
    if (tmp) await rm(tmp, { recursive: true, force: true }).catch(() => {});
  }
}
