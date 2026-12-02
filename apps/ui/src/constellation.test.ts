import type { FlightInfo } from '@fd/shared';
import { describe, expect, it } from 'vitest';
import { groupByConstellation } from './constellation';

const flight = (id: string, over: Partial<FlightInfo> = {}): FlightInfo => ({
  id,
  cwd: `C:UsersJane Doe.flightsshop\${id}`,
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
  repo: 'C:UsersJane Doeshop',
  path: `C:UsersJane Doe.flightsshop\${branch}`,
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
