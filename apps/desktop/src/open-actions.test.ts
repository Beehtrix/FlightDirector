import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { type OpenDeps, openFlightFolder, openLegal } from './open-actions.js';

/** A file system of these folders and files, and a shell that records what it opened. */
function fake(folders: string[], files: string[] = []) {
  const opened: string[] = [];
  const deps: OpenDeps = {
    stat: async (p) => {
      const isDir = folders.includes(p);
      const isFile = files.includes(p);
      if (!isDir && !isFile) throw Object.assign(new Error('ENOENT'), { code: 'ENOENT' });
      return { isDirectory: () => isDir, isFile: () => isFile };
    },
    openPath: async (p) => {
      opened.push(p);
      return '';
    },
  };
  return { deps, opened };
}

const work = path.join('C:', 'Users', 'Jane Doe', 'My Repos', 'shop');
const gone = path.join('C:', 'work', '.flights', 'shop', 'x');

describe('openFlightFolder (#298)', () => {
  const flights = async () => [
    { id: 'f1', cwd: work },
    { id: 'rel', cwd: 'relative\\folder' },
    { id: 'gone', cwd: gone },
  ];

  it('opens the folder the daemon reports for the flight, spaces and all', async () => {
    const { deps, opened } = fake([work]);
    expect(await openFlightFolder('f1', flights, deps)).toBe(true);
    expect(opened).toEqual([work]);
  });

  it('opens nothing for an unknown id, a bad id, a relative folder, or one that is gone', async () => {
    // A program beside the gone folder's name, which Windows would try for the bare name.
    const { deps, opened } = fake([], [`${gone}.cmd`]);
    for (const raw of ['nope', '../f1', 42, null, 'rel', 'gone']) {
      expect(await openFlightFolder(raw, flights, deps)).toBe(false);
    }
    expect(opened).toEqual([]);
  });

  it('opens nothing when the daemon does not answer', async () => {
    const { deps, opened } = fake([work]);
    expect(await openFlightFolder('f1', async () => null, deps)).toBe(false);
    expect(opened).toEqual([]);
  });
});

describe('openLegal (#298)', () => {
  const app = path.join('C:', 'Program Files', 'FlightDirector', 'resources', 'app.asar');

  it('opens one of the two fixed files from the app folder', async () => {
    const licence = path.join(app, 'LICENSE.md');
    const { deps, opened } = fake([], [licence]);
    expect(await openLegal('licence', app, deps)).toBe(true);
    expect(opened).toEqual([licence]);
  });

  it('opens nothing for another name, or a file that is not there', async () => {
    const { deps, opened } = fake([path.join(app, 'THIRD-PARTY-NOTICES.txt')]);
    expect(await openLegal('notices', app, deps)).toBe(false); // a folder, not a file
    expect(await openLegal('licence', app, deps)).toBe(false); // missing (a dev build)
    expect(await openLegal('../../evil.exe', app, deps)).toBe(false);
    expect(opened).toEqual([]);
  });
});
