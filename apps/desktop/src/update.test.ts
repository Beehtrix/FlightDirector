import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { compareVersions, installerPath, parseManifest, updateFrom } from './update.js';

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
});
