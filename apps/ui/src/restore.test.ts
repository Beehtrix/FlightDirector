import type { DockLayout, FlightInfo } from '@fd/shared';
import type { DockviewApi, SerializedDockview } from 'dockview-react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { applyPreset, fillEmptyTiles } from './dock';
import { loadLayout, remapLayout, restoreBoard } from './restore';

vi.mock('./dock', async (actual) => ({
  ...(await actual<typeof import('./dock')>()),
  applyPreset: vi.fn(),
  fillEmptyTiles: vi.fn(),
}));

const flight = (id: string, cwd: string, exited = false): FlightInfo => ({
  id,
  cwd,
  args: [],
  pid: 1,
  exit: exited ? { exitCode: 0 } : null,
  status: exited ? 'exited' : 'idle',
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

const A = 'C:\\Users\\Jane Doe\\repo-a';
const B = 'D:\\work\\repo-b';

/** Two groups side by side: g1 holds old flights x (active) and y as tabs, g2 holds an empty tile. */
function saved(): SerializedDockview {
  return {
    grid: {
      root: {
        type: 'branch',
        data: [
          { type: 'leaf', data: { id: 'g1', views: ['x', 'y'], activeView: 'x' }, size: 500 },
          { type: 'leaf', data: { id: 'g2', views: ['empty:old'], activeView: 'empty:old' } },
        ],
      },
      width: 1000,
      height: 600,
      orientation: 'HORIZONTAL',
    },
    panels: {
      x: {
        id: 'x',
        contentComponent: 'flight',
        title: 'repo-a',
        params: { flightId: 'x', cwd: A },
      },
      y: {
        id: 'y',
        contentComponent: 'flight',
        title: 'repo-b',
        params: { flightId: 'y', cwd: B },
      },
      'empty:old': { id: 'empty:old', contentComponent: 'empty', title: 'Empty' },
    },
    activeGroup: 'g1',
  } as SerializedDockview;
}

function leaves(layout: SerializedDockview) {
  const root = layout.grid.root.data as { data: { views: string[]; activeView?: string } }[];
  return root.map((leaf) => leaf.data);
}

describe('remapLayout', () => {
  it('keeps panels whose flight still exists', () => {
    const out = remapLayout(saved(), [flight('x', A), flight('y', B)]);
    expect(Object.keys(out.panels).filter((id) => !id.startsWith('empty:'))).toEqual(['x', 'y']);
    expect(leaves(out)[0]).toMatchObject({ views: ['x', 'y'], activeView: 'x' });
  });

  it('matches a missing flight to a live flight in the same folder', () => {
    const out = remapLayout(saved(), [flight('new-b', B), flight('new-a', A)]);
    expect(leaves(out)[0]).toMatchObject({ views: ['new-a', 'new-b'], activeView: 'new-a' });
    expect(out.panels['new-a']).toMatchObject({
      id: 'new-a',
      contentComponent: 'flight',
      params: { flightId: 'new-a', cwd: A },
    });
  });

  it('turns unmatched flights into empty tiles with fresh ids', () => {
    const out = remapLayout(saved(), [flight('new-a', A), flight('dead-b', B, true)]);
    const [g1, g2] = leaves(out);
    expect(g1?.views[0]).toBe('new-a');
    const emptyId = g1?.views[1] as string;
    expect(emptyId).toMatch(/^empty:/);
    expect(out.panels[emptyId]).toEqual({ id: emptyId, contentComponent: 'empty', title: 'Empty' });
    expect(g2?.views[0]).toMatch(/^empty:/);
    expect(g2?.views[0]).not.toBe('empty:old');
    expect(g2?.activeView).toBe(g2?.views[0]);
  });

  it('never shows one flight twice, even if two panels share a folder', () => {
    const layout = saved();
    (layout.panels.y as { params: unknown }).params = { flightId: 'y', cwd: A };
    const out = remapLayout(layout, [flight('new-a', A)]);
    const views = leaves(out)[0]?.views ?? [];
    expect(views.filter((v) => v === 'new-a')).toHaveLength(1);
  });

  it('keeps a mission view, with no flights at all', () => {
    const layout = saved();
    const tab = {
      id: 'mission:m1',
      contentComponent: 'mission',
      title: 'Mission: Refunds',
      params: { missionId: 'm1' },
    };
    layout.panels['mission:m1'] = tab;
    const group = leaves(layout)[1];
    if (group) Object.assign(group, { views: ['mission:m1'], activeView: 'mission:m1' });
    const out = remapLayout(layout, []);
    expect(out.panels['mission:m1']).toEqual(tab);
    expect(leaves(out)[1]).toMatchObject({ views: ['mission:m1'], activeView: 'mission:m1' });
  });

  it('does not modify its input', () => {
    const layout = saved();
    const copy = structuredClone(layout);
    remapLayout(layout, []);
    expect(layout).toEqual(copy);
  });
});

describe('loadLayout', () => {
  it('refuses a layout with no tiles, so the caller builds a preset', () => {
    let loaded = false;
    const api = {
      fromJSON: () => {
        loaded = true;
      },
    } as unknown as DockviewApi;
    const emptyBoard = { grid: { root: { type: 'branch', data: [] } }, panels: {} };
    expect(loadLayout(api, emptyBoard, [flight('a', A)])).toBe(false);
    expect(loaded).toBe(false);
  });
});

describe('restoreBoard', () => {
  const board = [flight('a', A), flight('b', B), flight('c', A, true)];
  const fakeApi = (loaded: string[]) =>
    ({
      fromJSON: () => loaded.push('fromJSON'),
      clear: () => loaded.push('clear'),
    }) as unknown as DockviewApi;

  beforeEach(() => {
    vi.mocked(applyPreset).mockClear();
    vi.mocked(fillEmptyTiles).mockClear();
  });

  it('loads the last layout when there is one', () => {
    const loaded: string[] = [];
    restoreBoard(fakeApi(loaded), board, saved() as unknown as DockLayout, false);
    expect(loaded).toEqual(['fromJSON']);
    expect(applyPreset).not.toHaveBeenCalled();
  });

  it('builds the preset that fits the live flights when there is no last layout', () => {
    const api = fakeApi([]);
    restoreBoard(api, board, null, false);
    // Two live flights fit the two-tile preset; the exited one does not count.
    expect(applyPreset).toHaveBeenCalledWith(api, 2, board);
    expect(fillEmptyTiles).not.toHaveBeenCalled();
  });

  it('keeps a built board and fills its empty tiles when the last layout does not load', () => {
    const loaded: string[] = [];
    const api = {
      fromJSON: () => {
        throw new Error('old dockview');
      },
      clear: () => loaded.push('clear'),
    } as unknown as DockviewApi;
    const quiet = vi.spyOn(console, 'error').mockImplementation(() => {});
    restoreBoard(api, board, saved() as unknown as DockLayout, true);
    quiet.mockRestore();
    expect(applyPreset).not.toHaveBeenCalled();
    expect(fillEmptyTiles).toHaveBeenCalledWith(api, board);
  });
});

describe('remapLayout with diff and file tabs', () => {
  /** One group: flight x, a diff tab and a file tab of x (active), and a diff tab of hidden flight h. */
  function withTabs(): SerializedDockview {
    const layout = saved();
    const g1 = leaves(layout)[0] as { views: string[]; activeView?: string };
    const diffId = 'diff:x:{"kind":"working","path":"a.ts"}';
    g1.views = ['x', diffId, 'file:x:src/b.ts', 'diff:h:{"kind":"working","path":"c.ts"}'];
    g1.activeView = 'file:x:src/b.ts';
    Object.assign(layout.panels, {
      [diffId]: {
        id: diffId,
        contentComponent: 'diff',
        title: 'a.ts',
        params: { flightId: 'x', spec: { kind: 'working', path: 'a.ts' } },
      },
      'file:x:src/b.ts': {
        id: 'file:x:src/b.ts',
        contentComponent: 'file',
        title: 'b.ts',
        params: { flightId: 'x', path: 'src/b.ts' },
      },
      'diff:h:{"kind":"working","path":"c.ts"}': {
        id: 'diff:h:{"kind":"working","path":"c.ts"}',
        contentComponent: 'diff',
        title: 'c.ts',
        params: { flightId: 'h', spec: { kind: 'working', path: 'c.ts' } },
      },
    });
    return layout;
  }

  it('moves tabs to the new id of their flight and drops tabs whose flight is gone', () => {
    const out = remapLayout(withTabs(), [flight('new-a', A), flight('y', B)]);
    const [g1] = leaves(out);
    expect(g1?.views).toEqual([
      'new-a',
      'diff:new-a:{"kind":"working","path":"a.ts"}',
      'file:new-a:src/b.ts',
    ]);
    expect(g1?.activeView).toBe('file:new-a:src/b.ts');
    expect(out.panels['file:new-a:src/b.ts']).toMatchObject({
      contentComponent: 'file',
      params: { flightId: 'new-a', path: 'src/b.ts' },
    });
    expect(Object.keys(out.panels).some((id) => id.includes(':h:'))).toBe(false);
  });

  it('keeps tabs unchanged when their flight still exists', () => {
    const out = remapLayout(withTabs(), [flight('x', A), flight('y', B), flight('h', B)]);
    expect(leaves(out)[0]?.views).toHaveLength(4);
  });

  it('gives a tile whose only tabs were dropped an empty tile', () => {
    const layout = withTabs();
    const g2 = leaves(layout)[1] as { views: string[]; activeView?: string };
    g2.views = ['diff:h:{"kind":"working","path":"c.ts"}'];
    g2.activeView = g2.views[0];
    delete layout.panels['empty:old'];
    const out = remapLayout(layout, [flight('x', A)]);
    const [, after] = leaves(out);
    expect(after?.views).toHaveLength(1);
    expect(after?.views[0]).toMatch(/^empty:/);
    expect(after?.activeView).toBe(after?.views[0]);
    expect(out.panels[after?.views[0] as string]).toMatchObject({ contentComponent: 'empty' });
  });
});
