import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  grantsWrite,
  makePrivate,
  otherWriters,
  parentFolders,
  savedSddl,
  sharedFolderReason,
  whoamiSid,
  writerName,
} from './acl.js';

const ME = 'S-1-5-21-1-2-3-1001';

describe('grantsWrite', () => {
  it('reads hex masks', () => {
    expect(grantsWrite('0x1301bf')).toBe(true); // Modify
    expect(grantsWrite('0x1200a9')).toBe(false); // Read and execute
    expect(grantsWrite('0x2')).toBe(true);
  });

  it('reads rights codes, counting unknown ones as writes', () => {
    expect(grantsWrite('FA')).toBe(true);
    expect(grantsWrite('FW')).toBe(true);
    expect(grantsWrite('SDGXGWGR')).toBe(true);
    expect(grantsWrite('GXGR')).toBe(false);
    expect(grantsWrite('FRFX')).toBe(false);
    expect(grantsWrite('ZZ')).toBe(true);
  });
});

describe('otherWriters', () => {
  it('accepts a folder only this user, SYSTEM, and Administrators can write', () => {
    const sddl = `D:AI(A;OICIID;FA;;;SY)(A;OICIID;FA;;;BA)(A;OICIID;FA;;;${ME})(A;OICIIO;FA;;;CO)`;
    expect(otherWriters(sddl, ME)).toEqual([]);
  });

  it('finds the inherited Modify for Authenticated Users on a secondary drive', () => {
    const sddl =
      'D:(A;ID;FA;;;BA)(A;OICIIOID;GA;;;BA)(A;ID;FA;;;SY)(A;OICIIOID;GA;;;SY)' +
      '(A;ID;0x1301bf;;;AU)(A;OICIIOID;SDGXGWGR;;;AU)(A;ID;0x1200a9;;;BU)(A;OICIIOID;GXGR;;;BU)';
    expect(otherWriters(sddl, ME)).toEqual(['AU']);
  });

  it('counts another user and inherit-only grants, and ignores deny ACEs and readers', () => {
    const other = 'S-1-5-21-1-2-3-1002';
    const sddl = `D:(D;;FA;;;WD)(A;OICIIO;FW;;;${other})(A;;FR;;;WD)`;
    expect(otherWriters(sddl, ME)).toEqual([other]);
  });

  it('reads only the DACL, not an integrity label after it', () => {
    const sddl = `D:(A;OICI;FA;;;SY)(A;OICI;FA;;;${ME})S:P(ML;OINPIO;NW;;;HI)`;
    expect(otherWriters(sddl, ME)).toEqual([]);
  });
});

describe('otherWriters for a folder above the update folder', () => {
  // As `icacls /save` gives them on a default Windows install.
  const SYSTEM_ROOT =
    'D:(A;OICI;FA;;;BA)(A;OICI;FA;;;SY)(A;OICI;0x1200a9;;;BU)(A;OICIIO;SDGXGWGR;;;AU)(A;;LC;;;AU)' +
    'S:P(ML;OINPIO;NW;;;HI)';
  const SECOND_DRIVE_ROOT =
    'D:(A;;FA;;;BA)(A;OICIIO;GA;;;BA)(A;;FA;;;SY)(A;OICIIO;GA;;;SY)' +
    '(A;;0x1301bf;;;AU)(A;OICIIO;SDGXGWGR;;;AU)(A;;0x1200a9;;;BU)(A;OICIIO;GXGR;;;BU)';
  const USERS = 'D:PAI(A;OICI;FA;;;SY)(A;OICI;FA;;;BA)(A;;0x1200a9;;;BU)(A;;0x1200a9;;;WD)';
  const PROFILE = `D:P(A;OICI;FA;;;SY)(A;OICI;FA;;;BA)(A;OICI;FA;;;${ME})`;

  it('accepts the folders above a folder in the user profile', () => {
    expect(otherWriters(PROFILE, ME, 'parent')).toEqual([]);
    expect(otherWriters(USERS, ME, 'parent')).toEqual([]);
    expect(otherWriters(SYSTEM_ROOT, ME, 'root')).toEqual([]);
  });

  it('accepts Program Files, which TrustedInstaller owns (#233)', () => {
    const PROGRAM_FILES =
      'D:PAI(A;;FA;;;S-1-5-80-956008885-3418522649-1831038044-1853292631-2271478464)' +
      '(A;CIIO;GA;;;S-1-5-80-956008885-3418522649-1831038044-1853292631-2271478464)' +
      '(A;;0x1301bf;;;SY)(A;OICIIO;GA;;;SY)(A;;0x1301bf;;;BA)(A;OICIIO;GA;;;BA)' +
      '(A;;0x1200a9;;;BU)(A;OICIIO;GXGR;;;BU)(A;OICIIO;GA;;;CO)(A;;0x1200a9;;;AC)' +
      '(A;OICIIO;GXGR;;;AC)(A;;0x1200a9;;;S-1-15-2-2)(A;OICIIO;GXGR;;;S-1-15-2-2)';
    expect(otherWriters(PROGRAM_FILES, ME, 'parent')).toEqual([]);
    expect(otherWriters(PROGRAM_FILES, ME, 'target')).toEqual([]);
  });

  it('accepts a drive root where every user may add folders but not rename them', () => {
    // Modify on the root includes delete, which does nothing to a root, and no delete-child.
    expect(otherWriters(SECOND_DRIVE_ROOT, ME, 'root')).toEqual([]);
  });

  it('finds a folder on a second drive that every user may rename', () => {
    const inherited =
      'D:(A;ID;FA;;;BA)(A;ID;FA;;;SY)(A;ID;0x1301bf;;;AU)(A;OICIIOID;SDGXGWGR;;;AU)' +
      '(A;ID;0x1200a9;;;BU)';
    expect(otherWriters(inherited, ME, 'parent')).toEqual(['AU']);
  });

  it('finds delete-child, permission changes, and full control, on a root too', () => {
    const other = 'S-1-5-21-1-2-3-1002';
    expect(otherWriters('D:(A;;DT;;;BU)', ME, 'root')).toEqual(['BU']);
    expect(otherWriters('D:(A;;0x40;;;BU)', ME, 'parent')).toEqual(['BU']);
    expect(otherWriters(`D:(A;;WD;;;${other})(A;;WO;;;AU)`, ME, 'parent')).toEqual([other, 'AU']);
    expect(otherWriters('D:(A;OICI;FA;;;WD)', ME, 'root')).toEqual(['WD']);
    expect(otherWriters('D:(A;;SD;;;AU)', ME, 'root')).toEqual([]);
    expect(otherWriters('D:(A;;SD;;;AU)', ME, 'parent')).toEqual(['AU']);
  });

  it('ignores what only the children inherit, and adding files, which replace nothing', () => {
    expect(otherWriters('D:(A;OICIIO;FA;;;AU)', ME, 'parent')).toEqual([]);
    expect(otherWriters('D:(A;;FW;;;AU)(A;;DCLC;;;BU)', ME, 'parent')).toEqual([]);
    // The same grants on the update folder itself are writes.
    expect(otherWriters('D:(A;OICIIO;FA;;;AU)', ME)).toEqual(['AU']);
    expect(otherWriters('D:(A;;FW;;;AU)', ME)).toEqual(['AU']);
  });

  it('counts a rights code it does not know', () => {
    expect(otherWriters('D:(A;;ZZ;;;AU)', ME, 'parent')).toEqual(['AU']);
  });
});

describe('parentFolders', () => {
  it('lists the folders above, nearest first, down to the drive root', () => {
    expect(parentFolders('C:\\Users\\Jane Doe\\My Builds\\dist')).toEqual([
      'C:\\Users\\Jane Doe\\My Builds',
      'C:\\Users\\Jane Doe',
      'C:\\Users',
      'C:\\',
    ]);
    expect(parentFolders('D:\\builds\\')).toEqual(['D:\\']);
    expect(parentFolders('d:/Work Repos/app/../builds')).toEqual(['d:\\Work Repos', 'd:\\']);
  });

  it('has none for a drive root', () => {
    expect(parentFolders('D:\\')).toEqual([]);
  });

  it('stops at the share for a network folder', () => {
    expect(parentFolders('\\\\nas\\Team Share\\fd builds\\dist')).toEqual([
      '\\\\nas\\Team Share\\fd builds',
      '\\\\nas\\Team Share\\',
    ]);
    expect(parentFolders('\\\\nas\\Team Share\\')).toEqual([]);
    expect(parentFolders('\\\\nas\\Team Share')).toEqual([]);
  });
});

describe('savedSddl', () => {
  it('takes the line after the path', () => {
    expect(savedSddl('﻿dist\r\nD:(A;;FA;;;SY)\r\n')).toBe('D:(A;;FA;;;SY)');
    expect(savedSddl('dist\r\n')).toBeNull();
    expect(savedSddl('')).toBeNull();
  });

  it('reads a drive root, whose path line is empty', () => {
    expect(savedSddl('﻿\r\nD:(A;;FA;;;SY)\r\n')).toBe('D:(A;;FA;;;SY)');
    expect(savedSddl('a\r\nb\r\nD:(A;;FA;;;SY)\r\n')).toBeNull();
  });
});

describe('whoamiSid', () => {
  it('reads the SID from the CSV line', () => {
    expect(whoamiSid(`"pc\\some one","${ME}"\r\n`)).toBe(ME);
    expect(whoamiSid('nothing')).toBeNull();
  });
});

describe('writerName', () => {
  it('names common groups and leaves other SIDs as they are', () => {
    expect(writerName('AU')).toBe('Authenticated Users');
    expect(writerName('S-1-5-21-9')).toBe('S-1-5-21-9');
  });
});

describe.skipIf(process.platform !== 'win32')('sharedFolderReason', () => {
  it('accepts a new folder in this user temp folder, and fails closed on a missing file', async () => {
    const dir = mkdtempSync(path.join(os.tmpdir(), 'fd acl '));
    try {
      writeFileSync(path.join(dir, 'update.json'), '{}');
      expect(await sharedFolderReason(dir, ['update.json'])).toBeNull();
      expect(await sharedFolderReason(dir, ['missing.exe'])).toMatch(/^Could not check/);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe.skipIf(process.platform !== 'win32')('sharedFolderReason and the folders above', () => {
  it('refuses a private folder inside one that other users can rename, and names that one', async () => {
    const top = mkdtempSync(path.join(os.tmpdir(), 'fd acl above '));
    const icacls = path.join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'icacls.exe');
    try {
      const parent = path.join(top, 'Shared Builds');
      const dir = path.join(parent, 'dist');
      mkdirSync(dir, { recursive: true });
      writeFileSync(path.join(dir, 'update.json'), '{}');
      expect(await sharedFolderReason(dir, ['update.json'])).toBeNull();
      // Modify for Users on the parent alone: nothing in it inherits the grant.
      execFileSync(icacls, [parent, '/grant', '*S-1-5-32-545:M'], { windowsHide: true });
      const reason = await sharedFolderReason(dir, ['update.json']);
      expect(reason).toMatch(/rename or replace/);
      expect(reason).toContain(`${parent}, a folder above the update folder (Users)`);
      // The folder itself is still private, which is what `pnpm package` can make it.
      expect(await sharedFolderReason(dir, ['update.json'], { parents: false })).toBeNull();
    } finally {
      rmSync(top, { recursive: true, force: true });
    }
  });
});

describe.skipIf(process.platform !== 'win32')('makePrivate', () => {
  it('leaves a shared folder and the files in it writable only by this user, SYSTEM, and Administrators', async () => {
    const dir = mkdtempSync(path.join(os.tmpdir(), 'fd private '));
    const icacls = path.join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'icacls.exe');
    try {
      // Shared the way a second drive's root shares it, plus an explicit grant on one file.
      execFileSync(icacls, [dir, '/grant', '*S-1-1-0:(OI)(CI)M'], { windowsHide: true });
      mkdirSync(path.join(dir, 'win-unpacked'));
      writeFileSync(path.join(dir, 'win-unpacked', 'app.exe'), 'x');
      writeFileSync(path.join(dir, 'Setup.exe'), 'x');
      execFileSync(icacls, [path.join(dir, 'Setup.exe'), '/grant', '*S-1-5-32-545:M'], {
        windowsHide: true,
      });
      const files = ['Setup.exe', path.join('win-unpacked', 'app.exe')];
      expect(await sharedFolderReason(dir, files)).toMatch(/Everyone/);

      await makePrivate(dir);
      expect(await sharedFolderReason(dir, files)).toBeNull();
      // A file written afterwards, such as update.json, inherits the private ACL.
      writeFileSync(path.join(dir, 'update.json'), '{}');
      expect(await sharedFolderReason(dir, ['update.json'])).toBeNull();
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
