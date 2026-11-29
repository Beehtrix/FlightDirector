import type { FlightInfo } from '@fd/shared';
import type { DockviewApi, SerializedDockview } from 'dockview-react';
import { describe, expect, it } from 'vitest';
import { loadLayout, remapLayout } from './restore';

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
