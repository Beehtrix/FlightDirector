import { createHash } from 'node:crypto';
import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  compareVersions,
  copyVerifiedInstaller,
  installerPath,
  installRefusal,
  installUpdate,
  parseManifest,
  removeOldInstallerCopies,
  updateFrom,
  verifyInstaller,
  verifyUpdate,
} from './update.js';

describe('the install trust gate', () => {
  it('refuses a copy run from the repo before anything is read', () => {
    expect(installRefusal(false)).toMatch(/installed app/);
    expect(installRefusal(true)).toBeNull();
  });

  it('refuses a builds folder other users can change, even with a good checksum', async () => {
    const verify = vi.fn(async () => ({ exe: 'C:\\builds\\setup.exe' }));
    const shared = vi.fn(async () => 'Other users can change C:\\builds.');
    expect(await verifyUpdate('C:\\builds', manifest, { verify, shared })).toEqual({
      error: 'Other users can change C:\\builds.',
    });
    expect(shared).toHaveBeenCalledWith('C:\\builds', ['update.json', manifest.file]);
  });

  it('never looks at the folder when the checksum fails, and passes a good private one', async () => {
    const shared = vi.fn(async () => null);
    const bad = vi.fn(async () => ({ error: 'size does not match' }));
    expect(await verifyUpdate('C:\\builds', manifest, { verify: bad, shared })).toEqual({
      error: 'size does not match',
    });
    expect(shared).not.toHaveBeenCalled();
    const good = vi.fn(async () => ({ exe: 'C:\\builds\\setup.exe' }));
    expect(await verifyUpdate('C:\\builds', manifest, { verify: good, shared })).toEqual({
      exe: 'C:\\builds\\setup.exe',
    });
  });
});

const manifest = {
  version: '0.1.2',
  file: 'FlightDirector Setup 0.1.2.exe',
  sha512: 'a'.repeat(128),
  size: 1234,
  builtAt: '2026-11-29T20:00:00.000Z',
};

describe('compareVersions', () => {
  it('compares numerically, part by part', () => {
    expect(compareVersions('0.1.10', '0.1.9')).toBeGreaterThan(0);
    expect(compareVersions('0.2.0', '0.10.0')).toBeLessThan(0);
    expect(compareVersions('1.0.0', '1.0.0')).toBe(0);
  });
});

describe('parseManifest', () => {
  it('accepts a manifest from pnpm package and rejects anything else', () => {
    expect(parseManifest(JSON.stringify(manifest))).toEqual(manifest);
    expect(parseManifest('{ nope')).toBeNull();
    expect(parseManifest(JSON.stringify({ ...manifest, version: 'latest' }))).toBeNull();
    expect(parseManifest(JSON.stringify({ ...manifest, sha512: 'short' }))).toBeNull();
  });
});

describe('updateFrom', () => {
  it('offers only a newer version', () => {
    expect(updateFrom('0.1.1', manifest)).toEqual(manifest);
    expect(updateFrom('0.1.2', manifest)).toBeNull();
    expect(updateFrom('0.2.0', manifest)).toBeNull();
    expect(updateFrom('0.1.1', null)).toBeNull();
  });
});

describe('installerPath', () => {
  const dir = path.join('C:\\', 'Users', 'Jane Doe', 'FlightDirector', 'release', 'dist');

  it('resolves the installer inside the update folder', () => {
    expect(installerPath(dir, manifest.file)).toBe(path.join(dir, manifest.file));
  });

  it('refuses a file outside the folder or one that is not an .exe', () => {
    expect(installerPath(dir, '..\\evil.exe')).toBeNull();
    expect(installerPath(dir, 'C:\\Windows\\evil.exe')).toBeNull();
    expect(installerPath(dir, 'notes.txt')).toBeNull();
  });

  it('refuses a name with a drive or stream colon, or a wildcard', () => {
    // Not absolute, and on the folder's own drive it resolves to a file inside the folder.
    expect(installerPath(dir, 'C:Setup.exe')).toBeNull();
    expect(installerPath(dir, 'Setup.exe:other.exe')).toBeNull();
    expect(installerPath(dir, '*.exe')).toBeNull();
  });
});

describe('verifyInstaller', () => {
  let dir: string;
  const bytes = Buffer.from('MZ installer bytes');
  const good = () => ({
    ...manifest,
    file: 'FlightDirector Setup 0.1.2.exe',
    size: bytes.length,
    sha512: createHash('sha512').update(bytes).digest('hex'),
  });

  beforeEach(async () => {
    dir = await mkdtemp(path.join(os.tmpdir(), 'fd update '));
    await writeFile(path.join(dir, 'FlightDirector Setup 0.1.2.exe'), bytes);
  });
  afterEach(async () => {
    await rm(dir, { recursive: true, force: true });
  });

  it('returns the installer when its size and SHA-512 match', async () => {
    expect(await verifyInstaller(dir, good())).toEqual({
      exe: path.join(dir, 'FlightDirector Setup 0.1.2.exe'),
    });
  });

  it('refuses a size one byte off, then a changed byte of the same size', async () => {
    expect(await verifyInstaller(dir, { ...good(), size: bytes.length + 1 })).toEqual({
      error: 'The installer is not the size its update.json says.',
    });
    const changed = Buffer.from(bytes);
    changed[0] = 0x4e;
    await writeFile(path.join(dir, 'FlightDirector Setup 0.1.2.exe'), changed);
    expect(await verifyInstaller(dir, good())).toEqual({
      error: 'The installer does not match its checksum.',
    });
  });

  it('runs a verified copy, so later changes to the builds folder have no effect', async () => {
    const temp = path.join(dir, 'temp');
    await mkdir(temp);
    const copied = await copyVerifiedInstaller(dir, good(), temp);
    if (!('exe' in copied)) throw new Error(copied.error);
    expect(path.dirname(path.dirname(copied.exe))).toBe(temp);
    await writeFile(path.join(dir, 'FlightDirector Setup 0.1.2.exe'), 'swapped');
    expect(await readFile(copied.exe)).toEqual(bytes);
    expect(await copyVerifiedInstaller(dir, good(), temp)).toEqual({
      error: 'The installer is not the size its update.json says.',
    });
    // The refused copy is removed; only the first, good one is left.
    expect(await readdir(temp)).toHaveLength(1);
  });

  it('removes the copies earlier updates left in temp, and nothing else there', async () => {
    const temp = path.join(dir, 'temp');
    await mkdir(temp);
    for (let i = 0; i < 2; i++) {
      const copied = await copyVerifiedInstaller(dir, good(), temp);
      if (!('exe' in copied)) throw new Error(copied.error);
    }
    await mkdir(path.join(temp, 'FlightDirector acl x'));
    await mkdir(path.join(temp, 'Other update'));
    // A file with the copy's name is not a copy folder.
    await writeFile(path.join(temp, 'FlightDirector update notes.txt'), 'keep');
    expect(await removeOldInstallerCopies(temp)).toBe(2);
    expect((await readdir(temp)).sort()).toEqual([
      'FlightDirector acl x',
      'FlightDirector update notes.txt',
      'Other update',
    ]);
    // A temp folder that is missing is not an error.
    expect(await removeOldInstallerCopies(path.join(temp, 'missing'))).toBe(0);
  });

  it('refuses a missing installer, and one outside the folder before reading it', async () => {
    const missing = await verifyInstaller(dir, { ...good(), file: 'Other.exe' });
    expect('error' in missing && missing.error).toMatch(/^Could not read the installer/);
    // A matching installer one folder up is still refused by its name, before it is read.
    const builds = path.join(dir, 'builds');
    await mkdir(builds);
    await writeFile(path.join(dir, 'x.exe'), bytes);
    expect(await verifyInstaller(builds, { ...good(), file: '..\\x.exe' })).toEqual({
      error: 'The update names an installer outside its folder.',
    });
  });
});

describe('installUpdate', () => {
  const steps = (over: Partial<Parameters<typeof installUpdate>[0]> = {}) => {
    const order: string[] = [];
    const all = {
      verify: async () => {
        order.push('verify');
        return { exe: 'a.exe' };
      },
      confirm: async () => {
        order.push('confirm');
        return true;
      },
      copy: async () => {
        order.push('copy');
        return { exe: 'copy.exe' };
      },
      run: vi.fn(async (exe: string) => void order.push(`run ${exe}`)),
      quit: vi.fn(() => void order.push('quit')),
      ...over,
    };
    return { all, order };
  };

  it('checks, asks, copies, then runs the copy and quits once it has started', async () => {
    const { all, order } = steps();
    expect(await installUpdate(all)).toBeNull();
    expect(order).toEqual(['verify', 'confirm', 'copy', 'run copy.exe', 'quit']);
  });

  it('stays open and says why when the installer cannot be started', async () => {
    const blocked = steps({
      run: vi.fn(async () => {
        throw new Error('spawn EACCES');
      }),
    });
    expect(await installUpdate(blocked.all)).toMatch(/^Could not start the installer: .*EACCES/);
    expect(blocked.all.quit).not.toHaveBeenCalled();
  });

  it('never quits when the check fails, the user cancels, or the copy fails or throws', async () => {
    const bad = steps({ verify: async () => ({ error: 'bad' }) });
    expect(await installUpdate(bad.all)).toBe('bad');
    const cancel = steps({ confirm: async () => false });
    expect(await installUpdate(cancel.all)).toBe('cancelled');
    const failed = steps({ copy: async () => ({ error: 'copy failed' }) });
    expect(await installUpdate(failed.all)).toBe('copy failed');
    const threw = steps({
      copy: async () => {
        throw new Error('disk full');
      },
    });
    expect(await installUpdate(threw.all)).toMatch(/^Could not copy the installer: .*disk full/);
    for (const s of [bad, cancel, failed, threw]) {
      expect(s.all.run).not.toHaveBeenCalled();
      expect(s.all.quit).not.toHaveBeenCalled();
    }
  });
});
