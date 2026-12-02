import type { FlightInfo } from '@fd/shared';
import { describe, expect, it } from 'vitest';
import {
  canMerge,
  conflictNote,
  constellationIdFor,
  crewRows,
  groupByConstellation,
  logLabel,
  mergeOutcome,
  mergeQuestion,
  overlapCount,
  overlapNote,
  overlapsBesideConflicts,
} from './constellation';

const flight = (id: string, over: Partial<FlightInfo> = {}): FlightInfo => ({
  id,
  cwd: `C:\\Users\\Jane Doe\\.flights\\shop\\${id}`,
  args: [],
  pid: 1,
  exit: null,
  status: 'idle',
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
  ...over,
});

const checkout = { id: '5f0c2a8e-3b1d-4e6f-9a7b-1c2d3e4f5a6b', name: 'Checkout' };
const search = { id: '0b6c1d2e-3f4a-4b5c-8d6e-7f8091a2b3c4', name: 'Search' };
const wt = (branch: string, base?: string) => ({
  repo: 'C:\\Users\\Jane Doe\\shop',
  path: `C:\\Users\\Jane Doe\\.flights\\shop\\${branch}`,
  branch,
  ...(base ? { base } : {}),
});

describe('groupByConstellation', () => {
  it('puts each constellation first, in order, then the flights in none', () => {
    const groups = groupByConstellation([
      flight('loose'),
      flight('api', { constellation: checkout, worktree: wt('c/api', 'develop') }),
      flight('find', { constellation: search }),
      flight('web', { constellation: checkout, worktree: wt('c/web', 'develop') }),
    ]);
    expect(
      groups.map((g) => [g.constellation?.name ?? null, g.base, g.flights.map((f) => f.id)]),
    ).toEqual([
      ['Checkout', 'develop', ['api', 'web']],
      ['Search', null, ['find']],
      [null, null, ['loose']],
    ]);
  });

  it('takes the base from any member that has one, and leaves out an empty loose group', () => {
    const groups = groupByConstellation([
      flight('a', { constellation: checkout }),
      flight('b', { constellation: checkout, worktree: wt('c/b', 'main') }),
    ]);
    expect(groups).toHaveLength(1);
    expect(groups[0]?.base).toBe('main');
    expect(groupByConstellation([])).toEqual([]);
  });
});

describe('overlapNote and overlapCount', () => {
  const names: Record<string, string> = { api: 'api', web: 'web', docs: 'docs' };
  const nameOf = (id: string) => names[id] ?? id;

  it('names the first file and who else edited it, with the rest counted and in the title', () => {
    const note = overlapNote(
      [
        { file: 'src/refund.ts', with: ['web'] },
        { file: 'README.md', with: ['web', 'docs'] },
      ],
      nameOf,
    );
    expect(note?.text).toBe('Also edited by web: src/refund.ts +1 more');
    expect(note?.title).toBe(
      'Files another member also edited:\nsrc/refund.ts (also web)\nREADME.md (also web, docs)',
    );
    expect(overlapNote([], nameOf)).toBeNull();
    expect(overlapNote(undefined, nameOf)).toBeNull();
  });

  it('says which branch a member would conflict with, base by name', () => {
    const api = flight('api', {
      worktree: wt('c/api', 'develop'),
      conflicts: [
        { with: 'web', files: ['src/refund.ts'] },
        { with: null, files: ['a.ts', 'b.ts'] },
      ],
    });
    expect(conflictNote(api, nameOf)).toEqual({
      text: 'Would conflict with web: src/refund.ts +1 more',
      title:
        'Committed work that would conflict if merged today:\nweb: src/refund.ts\ndevelop: a.ts, b.ts',
    });
    const onlyBase = flight('api', { conflicts: [{ with: null, files: ['a.ts', 'b.ts'] }] });
    expect(conflictNote(onlyBase, nameOf)?.text).toBe('Would conflict with the base: 2 files');
    expect(conflictNote(flight('api'), nameOf)).toBeNull();
    expect(conflictNote({ ...api, merged: true }, nameOf)).toBeNull();
  });

  it('counts each shared file once across the constellation', () => {
    const members = [flight('api'), flight('web')];
    const overlaps = new Map([
      ['api', [{ file: 'src/Refund.ts', with: ['web'] }]],
      ['web', [{ file: 'src\\refund.ts', with: ['api'] }]],
    ]);
    expect(overlapCount(members, overlaps)).toBe(1);
  });
});

describe('a member on the board', () => {
  it('does not warn about a shared file twice when it also conflicts there', () => {
    const api = flight('api', { conflicts: [{ with: 'web', files: ['src/Login.ts'] }] });
    const overlaps = [
      { file: 'src\\login.ts', with: ['web'] },
      { file: 'README.md', with: ['web'] },
    ];
    expect(overlapsBesideConflicts(overlaps, api)).toEqual([{ file: 'README.md', with: ['web'] }]);
    expect(overlapsBesideConflicts(undefined, api)).toEqual([]);
  });

  it('joins the running constellation of the same name instead of starting another', () => {
    const running = [flight('api', { constellation: checkout })];
    expect(constellationIdFor(' checkout ', running, () => 'new')).toBe(checkout.id);
    expect(constellationIdFor('Search', running, () => 'new')).toBe('new');
  });

  it('offers Merge only for a finished member with its worktree, not yet merged', () => {
    const member = (over: Partial<FlightInfo>) =>
      flight('api', { constellation: checkout, worktree: wt('c/api', 'main'), ...over });
    expect(canMerge(member({ status: 'done' }))).toBe(true);
    expect(canMerge(member({ status: 'needs-you' }))).toBe(false);
    expect(canMerge(member({ merged: true }))).toBe(false);
    expect(canMerge(member({ worktree: null, worktreeRemoved: true }))).toBe(false);
    expect(canMerge(flight('loose', { worktree: wt('c/x', 'main') }))).toBe(false);
  });
});

describe('mergeQuestion and mergeOutcome', () => {
  const landing = 'constellation/refunds/landing';

  it('asks with the commit count and where it lands, saying what stays untouched', () => {
    const q = mergeQuestion('api', 'constellation/refunds/api', {
      landing,
      landingExists: false,
      commits: 1,
      conflicts: [],
    });
    expect(q.split('\n')[0]).toBe(
      'Merge api (constellation/refunds/api, 1 commit) into constellation/refunds/landing (created from the base)?',
    );
    expect(q).toContain('nothing is pushed');
    expect(
      mergeQuestion('web', 'b', { landing, landingExists: true, commits: 3, conflicts: [] }),
    ).toContain('3 commits) into constellation/refunds/landing?');
  });

  it('reports a merge, a conflict with its files, and a refusal', () => {
    expect(mergeOutcome('api', { merged: true, landing, commit: 'abc' })).toMatch(
      /^Merged api into constellation\/refunds\/landing\./,
    );
    expect(
      mergeOutcome('web', {
        merged: false,
        landing,
        conflicts: ['a.ts', 'b.ts'],
        reason: 'It conflicts.',
      }),
    ).toBe('It conflicts.\n\nConflicting files:\na.ts\nb.ts');
    expect(
      mergeOutcome('web', { merged: false, landing, conflicts: [], reason: 'Nothing new.' }),
    ).toBe('Nothing new.');
  });
});

describe('the mission view', () => {
  it('lists every plan member with its newest flight, in words', () => {
    const mission = {
      plan: {
        summary: '',
        members: [
          { name: 'api', task: 'Endpoint.', owns: [] },
          { name: 'web', task: 'Form.', owns: [] },
          { name: 'docs', task: 'Docs.', owns: [] },
        ],
      },
      started: [
        { name: 'api', flightId: 'a1' },
        { name: 'api', flightId: 'a2' },
        { name: 'web', flightId: 'w1' },
      ],
      owners: [{ path: 'src/**', member: 'API' }],
    } as unknown as Parameters<typeof crewRows>[0];
    const rows = crewRows(mission, [
      flight('a1', { exit: { exitCode: 0 }, stopped: true, status: 'exited' }),
      flight('a2', { status: 'needs-you' }),
      flight('w1', { exit: { exitCode: 1 }, status: 'error' }),
    ]);
    expect(rows.map((r) => [r.name, r.flight?.id ?? null, r.state, r.owns])).toEqual([
      ['api', 'a2', 'needs you', ['src/**']],
      ['web', 'w1', 'ended', []],
      ['docs', null, 'not started', []],
    ]);
  });

  it('names each kind of log line', () => {
    expect(logLabel('refused')).toBe('Refused');
    expect(logLabel('git')).toBe('Branch');
  });
});
