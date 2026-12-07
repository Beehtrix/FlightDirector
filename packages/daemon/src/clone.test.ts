import type { ChildProcess } from 'node:child_process';
import { EventEmitter } from 'node:events';
import { existsSync } from 'node:fs';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { PassThrough } from 'node:stream';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  CloneService,
  cloneError,
  cloneProgress,
  parseGitHubRepos,
  type SpawnClone,
} from './clone.js';
import { RequestError } from './errors.js';

describe('cloneProgress', () => {
  it("reads the latest step and percent from git's redrawn progress", () => {
    const stderr =
      "Cloning into 'repo'...\nremote: Enumerating objects: 27, done.\nReceiving objects:  10% (3/27)\rReceiving objects:  45% (12/27)\r";
    expect(cloneProgress(stderr)).toEqual({ phase: 'Receiving objects', percent: 45 });
    expect(cloneProgress(`${stderr}\nResolving deltas: 100% (5/5), done.\n`)).toEqual({
      phase: 'Resolving deltas',
      percent: 100,
    });
  });

  it('says it is connecting before git gives a number, and nothing before that', () => {
    expect(cloneProgress("Cloning into 'repo'...\n")).toEqual({
      phase: 'Connecting',
      percent: null,
    });
    expect(cloneProgress('')).toEqual({ phase: null, percent: null });
  });
});

describe('cloneError', () => {
  it('says what went wrong in plain words', () => {
    expect(
      cloneError("remote: Repository not found.\nfatal: repository 'https://x' not found"),
    ).toMatch(/^The repository was not found/);
    expect(cloneError('fatal: Authentication failed for https://x')).toMatch(/could not sign in/);
    expect(cloneError('git@github.com: Permission denied (publickey).')).toMatch(
      /could not sign in/,
    );
    expect(cloneError('fatal: unable to access: Could not resolve host: nope')).toMatch(
      /Could not reach the host/,
    );
    expect(cloneError("Cloning into 'x'...\nfatal: something else broke\n")).toBe(
      'something else broke',
    );
  });
});

describe('parseGitHubRepos', () => {
  it("keeps each repository's name, clone URLs, and visibility", () => {
    const json = JSON.stringify([
      {
        full_name: 'me/app',
        clone_url: 'https://github.com/me/app.git',
        ssh_url: 'git@github.com:me/app.git',
        private: true,
        description: 'An app',
      },
      { full_name: 'broken' },
    ]);
    expect(parseGitHubRepos(json)).toEqual([
      {
        name: 'me/app',
        url: 'https://github.com/me/app.git',
        sshUrl: 'git@github.com:me/app.git',
        private: true,
        description: 'An app',
      },
    ]);
  });
});

/** A stand-in for git clone: writes into the target, prints `stderr`, and exits with `code`. */
function fakeGit(code: number, stderr: string, calls: string[][], hold = false): SpawnClone {
  return (args) => {
    calls.push([...args]);
    const child = new EventEmitter() as ChildProcess & EventEmitter;
    const err = new PassThrough();
    // Killed, it writes nothing more, as git stops writing once it has exited.
    let killed = false;
    Object.assign(child, {
      stderr: err,
      kill: () => {
        killed = true;
        setTimeout(() => child.emit('close', null), 0);
      },
    });
    const target = args.at(-1) as string;
    setTimeout(async () => {
      try {
        if (killed) return;
        await mkdir(target, { recursive: true });
        if (killed) return;
        await writeFile(path.join(target, 'README.md'), 'hi');
      } catch {
        return; // the folder went (a cancel): nothing more to write
      }
      err.write(stderr);
      if (!hold) setTimeout(() => child.emit('close', code), 5);
    }, 5);
    return child;
  };
}

const settle = (svc: CloneService, id: string) =>
  new Promise<ReturnType<CloneService['status']>>((resolve) => {
    const tick = () => {
      const s = svc.status(id);
      if (s && s.state !== 'cloning') resolve(s);
      else setTimeout(tick, 5);
    };
    tick();
  });

describe('CloneService (#102)', () => {
  let parent: string;
  beforeEach(async () => {
    parent = await mkdtemp(path.join(os.tmpdir(), 'fd clone '));
  });
  afterEach(async () => {
    await rm(parent, { recursive: true, force: true });
  });
  const url = 'https://github.com/me/app.git';

  it('runs a fixed git clone with the URL after --, then adds the folder to Recent', async () => {
    const calls: string[][] = [];
    const recent: string[] = [];
    const svc = new CloneService(async (f) => void recent.push(f), fakeGit(0, '', calls));
    const started = await svc.start({ url, parent, folder: 'app' });
    expect(calls).toEqual([
      ['clone', '--progress', '--no-recurse-submodules', '--', url, path.join(parent, 'app')],
    ]);
    expect((await settle(svc, started.id))?.state).toBe('done');
    expect(recent).toEqual([path.join(parent, 'app')]);
  });

  it('removes the folder of a clone that failed, and says why', async () => {
    const svc = new CloneService(async () => {}, fakeGit(128, 'fatal: Authentication failed', []));
    const started = await svc.start({ url, parent, folder: 'app' });
    const end = await settle(svc, started.id);
    expect(end?.state).toBe('failed');
    expect(end?.error).toMatch(/could not sign in/);
    expect(existsSync(path.join(parent, 'app'))).toBe(false);
  });

  it('cancels a running clone and removes its folder', async () => {
    const svc = new CloneService(async () => {}, fakeGit(0, '', [], true));
    const started = await svc.start({ url, parent, folder: 'app' });
    // Cancel once the clone has written something, however slow the disk is.
    while (!existsSync(path.join(parent, 'app', 'README.md'))) {
      await new Promise((r) => setTimeout(r, 5));
    }
    expect((await svc.cancel(started.id))?.state).toBe('cancelled');
    expect(existsSync(path.join(parent, 'app'))).toBe(false);
  });

  it('refuses a folder that exists, a missing parent, and a URL it does not take', async () => {
    const calls: string[][] = [];
    const svc = new CloneService(async () => {}, fakeGit(0, '', calls));
    await mkdir(path.join(parent, 'taken'));
    await writeFile(path.join(parent, 'taken', 'keep.txt'), 'mine');
    await expect(svc.start({ url, parent, folder: 'taken' })).rejects.toThrow(/already exists/);
    expect(existsSync(path.join(parent, 'taken', 'keep.txt'))).toBe(true);
    await expect(
      svc.start({ url, parent: path.join(parent, 'nope'), folder: 'a' }),
    ).rejects.toThrow(/does not exist/);
    await expect(svc.start({ url: 'ext::sh -c x', parent, folder: 'a' })).rejects.toBeInstanceOf(
      RequestError,
    );
    expect(calls).toEqual([]);
  });

  it("refuses a second clone into a running clone's folder, and leaves the first alone", async () => {
    const calls: string[][] = [];
    const svc = new CloneService(async () => {}, fakeGit(0, '', calls, true));
    const both = await Promise.allSettled([
      svc.start({ url, parent, folder: 'app' }),
      svc.start({ url, parent, folder: 'app' }),
    ]);
    const won = both.flatMap((r) => (r.status === 'fulfilled' ? [r.value] : []));
    const lost = both.flatMap((r) => (r.status === 'rejected' ? [String(r.reason)] : []));
    expect(won).toHaveLength(1);
    expect(lost).toEqual([expect.stringMatching(/already exists/)]);
    expect(calls).toHaveLength(1);
    expect(existsSync(path.join(parent, 'app'))).toBe(true);
    await svc.cancel((won[0] as { id: string }).id);
  });
});
