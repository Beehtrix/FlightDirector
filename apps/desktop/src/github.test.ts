import { createHash } from 'node:crypto';
import { mkdtemp, readdir, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { downloadInstaller, ghProblem, latestRelease, type RunGh, UPDATE_REPO } from './github.js';

const bytes = Buffer.from('MZ installer bytes');
const manifest = {
  version: '1.7.1',
  file: 'FlightDirector Setup 1.7.1.exe',
  sha512: createHash('sha512').update(bytes).digest('hex'),
  size: bytes.length,
  builtAt: '2026-12-06T20:00:00.000Z',
};

/** A stand-in gh: answers release view and the update.json download, and records every call. */
function fakeGh(tag: string, json: unknown = manifest) {
  const calls: string[][] = [];
  const run: RunGh = async (args) => {
    calls.push([...args]);
    if (args[1] === 'view') return JSON.stringify({ tagName: tag });
    if (args.includes('update.json')) return JSON.stringify(json);
    throw new Error(`unexpected gh ${args.join(' ')}`);
  };
  return { run, calls };
}

describe('latestRelease', () => {
  it("reads the newest release's tag and update.json, from this repo only", async () => {
    const gh = fakeGh('v1.7.1');
    expect(await latestRelease(gh.run)).toEqual({ tag: 'v1.7.1', manifest });
    expect(gh.calls).toEqual([
      ['release', 'view', '--repo', UPDATE_REPO, '--json', 'tagName'],
      [
        'release',
        'download',
        'v1.7.1',
        '--repo',
        UPDATE_REPO,
        '--pattern',
        'update.json',
        '--output',
        '-',
      ],
    ]);
  });

  it('is null for a tag that is not a version, or an update.json for another version', async () => {
    const odd = fakeGh('nightly');
    expect(await latestRelease(odd.run)).toBeNull();
    expect(odd.calls).toHaveLength(1);
    expect(await latestRelease(fakeGh('v1.7.2').run)).toBeNull();
    expect(await latestRelease(fakeGh('v1.7.1', { version: '1.7.1' }).run)).toBeNull();
  });
});

describe('downloadInstaller', () => {
  let temp: string;
  beforeEach(async () => {
    temp = await mkdtemp(path.join(os.tmpdir(), 'fd gh '));
  });
  afterEach(async () => {
    await rm(temp, { recursive: true, force: true });
  });

  /** gh release download, writing `content` as the asset GitHub serves. */
  const serving =
    (content: Buffer): RunGh =>
    async (args) => {
      const dir = args[args.indexOf('--dir') + 1] as string;
      await writeFile(path.join(dir, 'FlightDirector.Setup.1.7.1.exe'), content);
      return '';
    };

  it('downloads into a new folder of its own and returns the checked installer', async () => {
    const got = await downloadInstaller(serving(bytes), 'v1.7.1', manifest, temp);
    if (!('exe' in got)) throw new Error(got.error);
    expect(path.basename(got.exe)).toBe('FlightDirector.Setup.1.7.1.exe');
    expect(path.dirname(path.dirname(got.exe))).toBe(temp);
    expect(path.basename(path.dirname(got.exe))).toMatch(/^FlightDirector update /);
  });

  it('removes a download that does not match update.json, or that failed', async () => {
    expect(
      await downloadInstaller(serving(Buffer.from('other')), 'v1.7.1', manifest, temp),
    ).toEqual({ error: 'The installer is not the size its update.json says.' });
    const failed = await downloadInstaller(
      async () => {
        throw Object.assign(new Error('exit 1'), { stderr: 'HTTP 404: Not Found' });
      },
      'v1.7.1',
      manifest,
      temp,
    );
    expect('error' in failed && failed.error).toMatch(/HTTP 404/);
    expect(await readdir(temp)).toEqual([]);
  });

  it('downloads nothing for a tag that is not a version', async () => {
    let ran = false;
    const run: RunGh = async () => {
      ran = true;
      return '';
    };
    expect(await downloadInstaller(run, '--repo=x', manifest, temp)).toEqual({
      error: 'Not a release of the app.',
    });
    expect(ran).toBe(false);
  });
});

describe('ghProblem', () => {
  it('says when gh is missing or not signed in, and else the first line it printed', () => {
    expect(ghProblem(Object.assign(new Error('spawn gh ENOENT'), { code: 'ENOENT' }))).toMatch(
      /GitHub CLI \(gh\), which was not found/,
    );
    expect(
      ghProblem({ stderr: 'To get started with GitHub CLI, please run:  gh auth login' }),
    ).toMatch(/not signed in/);
    expect(ghProblem({ stderr: '\nrelease not found\nmore' })).toBe(
      'Could not read GitHub Releases: release not found',
    );
  });
});
