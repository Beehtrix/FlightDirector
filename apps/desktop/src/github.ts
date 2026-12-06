// Updates come from this repo's GitHub Releases (docs/SPEC.md, Updates). The repo is private, so
// they are read with the GitHub CLI and the user's own `gh auth login`: the app holds no token.
// Once the repo is public this becomes plain HTTPS downloads (#13); only this file changes.
import { execFile } from 'node:child_process';
import { mkdtemp, rm } from 'node:fs/promises';
import path from 'node:path';
import type { UpdateManifest } from '@fd/shared';
import { COPY_PREFIX, parseManifest, verifyDownloaded } from './update.js';

/** The repo whose releases update the app. Fixed: the page can never name another. */
export const UPDATE_REPO = 'TMHSDigital/FlightDirector';

/** A release tag the app takes updates from: v and a version, as `pnpm update-app` tags it. */
const TAG = /^v\d+\.\d+\.\d+$/;

/** Runs gh with an argument array (never a shell), resolving to its standard output. */
export type RunGh = (args: readonly string[]) => Promise<string>;

export const runGh: RunGh = (args) =>
  new Promise((resolve, reject) => {
    execFile(
      'gh',
      [...args],
      // An installer is about 100 MB: give its download time, and keep gh's output small.
      { windowsHide: true, timeout: 600_000, maxBuffer: 4 * 1024 * 1024 },
      (err, stdout, stderr) => {
        if (err) reject(Object.assign(err, { stderr: String(stderr) }));
        else resolve(String(stdout));
      },
    );
  });

/** What to tell the user when gh failed: not installed, not signed in, or what it said. */
export function ghProblem(err: unknown): string {
  const e = err as { code?: unknown; stderr?: unknown; message?: unknown };
  if (e?.code === 'ENOENT') {
    return 'Updates come from GitHub Releases through the GitHub CLI (gh), which was not found. Install it, sign in with gh auth login, then Check now.';
  }
  const said = String(e?.stderr || e?.message || err).trim();
  if (/auth login|not logged in|authentication/i.test(said)) {
    return 'The GitHub CLI is not signed in. Run gh auth login, then Check now.';
  }
  const line = said.split(/\r?\n/).find((l) => l.trim() !== '') ?? said;
  return `Could not read GitHub Releases: ${line.slice(0, 200)}`;
}

/**
 * The newest release and its update.json, or null when its tag is not vX.Y.Z or its update.json
 * is missing a field, is not one, or names another version than the tag. Throws what gh threw.
 */
export async function latestRelease(
  run: RunGh,
): Promise<{ tag: string; manifest: UpdateManifest } | null> {
  const view = JSON.parse(
    await run(['release', 'view', '--repo', UPDATE_REPO, '--json', 'tagName']),
  ) as { tagName?: unknown };
  const tag = view.tagName;
  if (typeof tag !== 'string' || !TAG.test(tag)) return null;
  const json = await run([
    'release',
    'download',
    tag,
    '--repo',
    UPDATE_REPO,
    '--pattern',
    'update.json',
    '--output',
    '-',
  ]);
  const manifest = parseManifest(json);
  return manifest && `v${manifest.version}` === tag ? { tag, manifest } : null;
}

/**
 * Download a release's installer into a new folder of its own under `tempRoot` (named so the next
 * start clears it) and check it against the release's update.json. A download that fails or does
 * not match is removed. Never anything but this repo's release `tag`.
 */
export async function downloadInstaller(
  run: RunGh,
  tag: string,
  manifest: UpdateManifest,
  tempRoot: string,
): Promise<{ exe: string } | { error: string }> {
  if (!TAG.test(tag)) return { error: 'Not a release of the app.' };
  const dir = await mkdtemp(path.join(tempRoot, COPY_PREFIX));
  let result: { exe: string } | { error: string };
  try {
    await run([
      'release',
      'download',
      tag,
      '--repo',
      UPDATE_REPO,
      '--pattern',
      '*.exe',
      '--dir',
      dir,
    ]);
    result = await verifyDownloaded(dir, manifest);
  } catch (err) {
    result = { error: `Could not download the installer. ${ghProblem(err)}` };
  }
  if ('error' in result) await rm(dir, { recursive: true, force: true }).catch(() => {});
  return result;
}
