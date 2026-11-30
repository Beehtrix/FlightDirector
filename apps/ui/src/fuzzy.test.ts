import type { FlightInfo, FlightStatus } from '@fd/shared';
import { describe, expect, it } from 'vitest';
import { fuzzyScore, rankFlights, rankPaths } from './fuzzy';

const flight = (id: string, cwd: string, status: FlightStatus = 'idle'): FlightInfo => ({
  id,
  cwd,
  args: [],
  pid: 1,
  exit: null,
  status,
  statusSince: 0,
  sessionId: null,
  hasConversation: false,
  muted: false,
  notice: null,
  name: null,
  color: '#4e94ce',
  worktree: null,
  stopped: false,
  crashSeen: false,
  hooksMissing: false,
  promptPending: false,
});

describe('fuzzyScore', () => {
  it('matches letters in order, case-insensitively, and rejects the rest', () => {
    expect(fuzzyScore('fd', 'FlightDirector')).not.toBeNull();
    expect(fuzzyScore('df', 'FlightDirector')).toBeNull();
    expect(fuzzyScore('', 'anything')).toBe(0);
  });

  it('prefers consecutive letters and word starts', () => {
    const tight = fuzzyScore('api', 'api-server') as number;
    const loose = fuzzyScore('api', 'a-p-i') as number;
    expect(tight).toBeGreaterThan(loose);
    const start = fuzzyScore('ser', 'my-server') as number;
    const middle = fuzzyScore('erv', 'my-server') as number;
    expect(start).toBeGreaterThan(middle);
  });
});

describe('rankFlights', () => {
  const flights = [
    flight('a', 'D:\\work\\web-app', 'idle'),
    flight('b', 'D:\\work\\api-server', 'done'),
    flight('c', 'C:\\Users\\Jane Doe\\notes', 'needs-you'),
    flight('d', 'D:\\work\\api-client', 'working'),
  ];

  it('lists blocked, then finished, then the rest when the query is empty', () => {
    expect(rankFlights(flights, '').map((f) => f.id)).toEqual(['c', 'b', 'd', 'a']);
  });

  it('filters by folder name and path, best match first', () => {
    expect(rankFlights(flights, 'api').map((f) => f.id)).toEqual(['b', 'd']);
    expect(rankFlights(flights, 'jane').map((f) => f.id)).toEqual(['c']);
    expect(rankFlights(flights, 'zzz')).toEqual([]);
  });
});

describe('rankPaths', () => {
  const paths = [
    'src/app.ts',
    'docs/apple/notes.md',
    'packages/daemon/src/app.test.ts',
    'README.md',
  ];

  it('ranks a file name match first, then shorter paths, and drops non-matches', () => {
    expect(rankPaths(paths, 'app')).toEqual([
      'src/app.ts',
      'packages/daemon/src/app.test.ts',
      'docs/apple/notes.md',
    ]);
    expect(rankPaths(paths, 'zzz')).toEqual([]);
    expect(rankPaths(paths, '  ')).toEqual([]);
  });

  it('matches folders, takes backslashes as slashes, and caps the list', () => {
    expect(rankPaths(paths, 'daemon\\src\\app')).toEqual(['packages/daemon/src/app.test.ts']);
    expect(rankPaths(paths, 'a', 2)).toHaveLength(2);
  });
});
