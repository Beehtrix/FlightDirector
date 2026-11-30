import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  grantsWrite,
  otherWriters,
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
});

describe('savedSddl', () => {
  it('takes the line after the path', () => {
    expect(savedSddl('﻿dist\r\nD:(A;;FA;;;SY)\r\n')).toBe('D:(A;;FA;;;SY)');
    expect(savedSddl('dist\r\n')).toBeNull();
    expect(savedSddl('')).toBeNull();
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
