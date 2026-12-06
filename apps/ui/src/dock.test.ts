import type { FlightInfo } from '@fd/shared';
import type { DockviewApi } from 'dockview-react';
import { describe, expect, it } from 'vitest';
import {
  applyPreset,
  DIFF,
  EMPTY,
  FILE,
  FLIGHT,
  fillEmptyTiles,
  flightPanels,
  MISSION,
  openDiff,
  openFile,
  openMission,
  placeFlight,
  removeFlightPanels,
  replaceFlightPanel,
  showFlight,
  showInEmptyTiles,
  vacateFlightTile,
} from './dock';

/** The subset of dockview the dock helpers use, in memory: groups of panels, one active each. */
interface FakePanel {
  id: string;
  title?: string;
  params?: object;
  group: FakeGroup;
  api: {
    component: string;
    setActive(): void;
    moveTo(to: { group: FakeGroup }): void;
    updateParameters(params: object): void;
  };
}
interface FakeGroup {
  panels: FakePanel[];
  activePanel: FakePanel | undefined;
  api: { setSize(size: object): void };
}

interface AddOptions {
  id: string;
  component: string;
  title?: string;
  params?: object;
  position?: { referenceGroup?: FakeGroup; referencePanel?: FakePanel; direction?: string };
}

function fakeDock() {
  const groups: FakeGroup[] = [];
  let activeGroup: FakeGroup | undefined;
  const activated: string[] = [];

  const newGroup = (): FakeGroup => {
    const group: FakeGroup = {
      panels: [],
      activePanel: undefined,
      api: { setSize: () => undefined },
    };
    groups.push(group);
    return group;
  };
  const place = (panel: FakePanel, group: FakeGroup) => {
    panel.group = group;
    group.panels.push(panel);
    group.activePanel = panel;
    activeGroup = group;
  };
  const take = (panel: FakePanel) => {
    const group = panel.group;
    group.panels = group.panels.filter((p) => p !== panel);
    if (group.activePanel === panel) group.activePanel = group.panels.at(-1);
    if (group.panels.length === 0) {
      groups.splice(groups.indexOf(group), 1);
      if (activeGroup === group) activeGroup = groups[0];
    }
  };

  const api = {
    get groups() {
      return groups;
    },
    get panels() {
      return groups.flatMap((g) => g.panels);
    },
    get activeGroup() {
      return activeGroup;
    },
    get activePanel() {
      return activeGroup?.activePanel;
    },
    width: 1200,
    height: 800,
    clear: () => {
      groups.length = 0;
      activeGroup = undefined;
    },
    getPanel: (id: string) => api.panels.find((p) => p.id === id),
    addPanel: (options: AddOptions) => {
      const panel: FakePanel = {
        id: options.id,
        title: options.title,
        params: options.params,
        group: undefined as unknown as FakeGroup,
        api: {
          component: options.component,
          setActive: () => {
            activated.push(panel.id);
            panel.group.activePanel = panel;
            activeGroup = panel.group;
          },
          moveTo: ({ group }) => {
            take(panel);
            place(panel, group);
          },
          updateParameters: (params) => {
            panel.params = params;
          },
        },
      };
      const pos = options.position;
      const within = pos?.direction === 'within';
      const ref = pos?.referenceGroup ?? pos?.referencePanel?.group;
      place(panel, ref && within ? ref : pos || !activeGroup ? newGroup() : activeGroup);
      return panel;
    },
    removePanel: (panel: FakePanel) => take(panel),
  };
  return { api: api as unknown as DockviewApi, fake: api, activated };
}

const flight = (id: string, exited = false): FlightInfo => ({
  id,
  cwd: `C:\\Code\\${id}`,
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

const components = (fake: ReturnType<typeof fakeDock>['fake']) =>
  fake.groups.map((g) => g.panels.map((p) => `${p.api.component}:${p.id.split(':')[0]}`));

describe('applyPreset', () => {
  const mission = (fake: ReturnType<typeof fakeDock>['fake'], group: unknown) =>
    fake.addPanel({
      id: `${MISSION}:m1`,
      component: MISSION,
      title: 'Mission: Refunds',
      params: { missionId: 'm1' },
      position: { referenceGroup: group as never, direction: 'within' },
    });

  it('keeps a mission view that was the tab in use in its own column, still in use (#256)', () => {
    const { api, fake } = fakeDock();
    const a = flight('a');
    showFlight(api, a);
    mission(fake, fake.groups[0]);
    applyPreset(api, 1, [a]);
    expect(components(fake)).toEqual([[`${FLIGHT}:a`], [`${MISSION}:${MISSION}`]]);
    const kept = fake.getPanel(`${MISSION}:m1`);
    expect(kept).toMatchObject({ title: 'Mission: Refunds', params: { missionId: 'm1' } });
    expect(fake.activePanel).toBe(kept);
  });

  it('keeps a mission view beside the tiles when a flight was in use, which stays in use', () => {
    const { api, fake } = fakeDock();
    const [a, b] = [flight('a'), flight('b')];
    showFlight(api, a);
    mission(fake, fake.groups[0]);
    showFlight(api, b, { group: undefined, position: 'right' });
    applyPreset(api, 4, [a, b]);
    expect(components(fake)).toEqual([
      [`${FLIGHT}:b`],
      [`${FLIGHT}:a`],
      [`${EMPTY}:${EMPTY}`],
      [`${EMPTY}:${EMPTY}`],
      [`${MISSION}:${MISSION}`],
    ]);
    expect(fake.activePanel?.id).toBe('b');
  });

  it('lays out only the flights given, keeping a mission view (a launch, Show: #234)', () => {
    const { api, fake } = fakeDock();
    const [a, b] = [flight('a'), flight('b')];
    showFlight(api, a);
    mission(fake, fake.groups[0]);
    applyPreset(api, 1, [b]);
    expect(components(fake)).toEqual([[`${FLIGHT}:b`], [`${MISSION}:${MISSION}`]]);
  });

  it('keeps empty tiles beside a mission view when no flight takes them', () => {
    const { api, fake } = fakeDock();
    mission(fake, undefined);
    applyPreset(api, 2, []);
    expect(components(fake)).toEqual([
      [`${EMPTY}:${EMPTY}`],
      [`${EMPTY}:${EMPTY}`],
      [`${MISSION}:${MISSION}`],
    ]);
  });
});

describe('openMission', () => {
  it('opens a mission view in its own column, never on a flight tile (#256)', () => {
    const { api, fake } = fakeDock();
    showFlight(api, flight('a'));
    openMission(api, 'm1', 'Refunds');
    expect(components(fake)).toEqual([[`${FLIGHT}:a`], [`${MISSION}:${MISSION}`]]);
    openMission(api, 'm2', 'Docs');
    expect(components(fake)).toEqual([
      [`${FLIGHT}:a`],
      [`${MISSION}:${MISSION}`, `${MISSION}:${MISSION}`],
    ]);
  });

  it('only focuses one already open, and not even that when inactive', () => {
    const { api, fake, activated } = fakeDock();
    showFlight(api, flight('a'));
    openMission(api, 'm1', 'Refunds');
    fake.groups[0]?.panels[0]?.api.setActive();
    activated.length = 0;
    openMission(api, 'm1', 'Refunds', { inactive: true });
    expect(activated).toEqual([]);
    openMission(api, 'm1', 'Refunds');
    expect(activated).toEqual([`${MISSION}:m1`]);
    expect(fake.panels).toHaveLength(2);
  });

  it('opened inactive, shows in front of its column and hands focus back (#255)', () => {
    const { api, fake } = fakeDock();
    showFlight(api, flight('a'));
    openMission(api, 'm1', 'Refunds');
    const tile = fake.groups[0]?.panels[0];
    tile?.api.setActive();
    openMission(api, 'm2', 'Docs', { inactive: true });
    expect(fake.groups[1]?.activePanel?.id).toBe(`${MISSION}:m2`);
    expect(fake.activePanel).toBe(tile);
  });
});

describe('vacateFlightTile', () => {
  it('leaves an empty tile where a popped-out flight was, for it to come back to', () => {
    const { api, fake } = fakeDock();
    const [a, b] = [flight('a'), flight('b')];
    showFlight(api, a);
    showFlight(api, b, { group: undefined, position: 'right' });
    vacateFlightTile(api, 'a');
    expect(components(fake)).toEqual([[`${EMPTY}:${EMPTY}`], [`${FLIGHT}:b`]]);
    // Its window closed: the flight is new to the tiles again, and takes the tile it left.
    fillEmptyTiles(api, [a]);
    expect(components(fake)).toEqual([[`${FLIGHT}:a`], [`${FLIGHT}:b`]]);
  });

  it("keeps the flight's diff tab, and adds no placeholder beside it", () => {
    const { api, fake } = fakeDock();
    showFlight(api, flight('a'));
    fake.addPanel({
      id: `${DIFF}:1`,
      component: DIFF,
      params: { flightId: 'a' },
      position: { referenceGroup: fake.groups[0], direction: 'within' },
    });
    vacateFlightTile(api, 'a');
    expect(components(fake)).toEqual([[`${DIFF}:${DIFF}`]]);
  });

  it('brings the flight back to the tile it left, beside the tab still there (#237)', () => {
    const { api, fake } = fakeDock();
    const [a, b] = [flight('a'), flight('b')];
    showFlight(api, a);
    fake.addPanel({
      id: `${DIFF}:1`,
      component: DIFF,
      params: { flightId: 'a' },
      position: { referenceGroup: fake.groups[0], direction: 'within' },
    });
    showFlight(api, b, { group: undefined, position: 'right' });
    vacateFlightTile(api, 'a');
    // No empty tile on the board: it still goes back where it was.
    fillEmptyTiles(api, [a]);
    expect(components(fake)).toEqual([[`${DIFF}:${DIFF}`, `${FLIGHT}:a`], [`${FLIGHT}:b`]]);
    expect(fake.activePanel?.id).toBe('b');
  });

  it('fills the tile a flight left when it comes back, even with other empty tiles first', () => {
    const { api, fake } = fakeDock();
    const [a, b] = [flight('a'), flight('b')];
    fake.addPanel({ id: 'empty:1', component: EMPTY });
    showFlight(api, a, { group: undefined, position: 'right' });
    vacateFlightTile(api, 'a');
    fillEmptyTiles(api, [a, b]);
    expect(components(fake)).toEqual([[`${FLIGHT}:b`], [`${FLIGHT}:a`]]);
  });
});

describe('showFlight', () => {
  it('only activates a flight that is already on the board', () => {
    const { api, fake, activated } = fakeDock();
    const a = flight('a');
    showFlight(api, a);
    showFlight(api, flight('b'), { group: undefined, position: 'right' });
    showFlight(api, a);
    expect(fake.panels.filter((p) => p.id === 'a')).toHaveLength(1);
    expect(activated).toEqual(['a']);
  });

  it('replaces the placeholder when dropped into the center of its group', () => {
    const { api, fake } = fakeDock();
    const empty = fake.addPanel({ id: `${EMPTY}:1`, component: EMPTY });
    showFlight(api, flight('a'), { group: empty.group as never, position: 'center' });
    expect(components(fake)).toEqual([[`${FLIGHT}:a`]]);
  });
});

describe('removeFlightPanels', () => {
  it("leaves an empty tile for a group's only panel and drops the flight's other tabs", () => {
    const { api, fake } = fakeDock();
    showFlight(api, flight('a'));
    const tile = fake.groups[0];
    fake.addPanel({
      id: 'b',
      component: FLIGHT,
      params: { flightId: 'b' },
      position: { direction: 'right' },
    });
    const other = fake.groups[1];
    fake.addPanel({
      id: `${DIFF}:a:x`,
      component: DIFF,
      params: { flightId: 'a' },
      position: { referenceGroup: other, direction: 'within' },
    });
    fake.addPanel({
      id: `${FILE}:a:y`,
      component: FILE,
      params: { flightId: 'a' },
      position: { referenceGroup: other, direction: 'within' },
    });
    expect(flightPanels(api, 'a').map((p) => p.id)).toEqual(['a', `${DIFF}:a:x`, `${FILE}:a:y`]);
    removeFlightPanels(api, 'a');
    expect(fake.groups[0]).toBe(tile);
    expect(components(fake)).toEqual([[`${EMPTY}:${EMPTY}`], [`${FLIGHT}:b`]]);
  });
});

describe('replaceFlightPanel', () => {
  it("moves the old flight's tile, diff tabs, and file tabs to the resumed flight in place", () => {
    const { api, fake } = fakeDock();
    showFlight(api, flight('old'));
    const tile = fake.groups[0];
    const tab = fake.addPanel({
      id: `${FILE}:old:a.ts`,
      component: FILE,
      params: { flightId: 'old', path: 'a.ts' },
      position: { direction: 'right' },
    });
    const diff = fake.addPanel({
      id: `${DIFF}:old:x`,
      component: DIFF,
      params: { flightId: 'old', spec: { kind: 'unstaged', path: 'a.ts' } },
      position: { referenceGroup: tab.group, direction: 'within' },
    });
    const other = fake.addPanel({
      id: `${FILE}:b:a.ts`,
      component: FILE,
      params: { flightId: 'b', path: 'a.ts' },
      position: { referenceGroup: tab.group, direction: 'within' },
    });
    replaceFlightPanel(api, 'old', flight('new'));
    expect(tile?.panels.map((p) => p.id)).toEqual(['new']);
    // The same panels, so an open editor and its unsaved text stay.
    expect(fake.panels).toContain(tab);
    expect(tab.params).toEqual({ flightId: 'new', path: 'a.ts' });
    expect(diff.params).toEqual({ flightId: 'new', spec: { kind: 'unstaged', path: 'a.ts' } });
    expect(other.params).toEqual({ flightId: 'b', path: 'a.ts' });
    // Opening the same file again finds the moved tab instead of opening a second one.
    const count = fake.panels.length;
    openFile(api, 'new:a.ts', 'a.ts', { flightId: 'new', path: 'a.ts' });
    expect(fake.panels).toHaveLength(count);
  });

  it('moves a resumed flight the board already put in an empty tile back to its old tile', () => {
    const { api, fake } = fakeDock();
    showFlight(api, flight('old', true));
    const tile = fake.groups[0];
    fake.addPanel({ id: `${EMPTY}:1`, component: EMPTY, position: { direction: 'right' } });
    // The flight list push arrived before the resume call returned.
    fillEmptyTiles(api, [flight('new')]);
    expect(components(fake)).toEqual([[`${FLIGHT}:old`], [`${FLIGHT}:new`]]);
    replaceFlightPanel(api, 'old', flight('new'));
    expect(tile?.panels.map((p) => p.id)).toEqual(['new']);
    expect(components(fake)).toEqual([[`${FLIGHT}:new`], [`${EMPTY}:${EMPTY}`]]);
  });
});

describe('showInEmptyTiles', () => {
  it('puts the flights that are in no tile into empty tiles, exited ones too', () => {
    const { api, fake } = fakeDock();
    showFlight(api, flight('shown'));
    for (const n of [1, 2, 3]) {
      fake.addPanel({ id: `${EMPTY}:${n}`, component: EMPTY, position: { direction: 'right' } });
    }
    showInEmptyTiles(api, [flight('shown'), flight('gone', true), flight('new')]);
    expect(components(fake)).toEqual([
      [`${FLIGHT}:shown`],
      [`${FLIGHT}:gone`],
      [`${FLIGHT}:new`],
      [`${EMPTY}:${EMPTY}`],
    ]);
  });

  it('leaves out the flights that no empty tile is left for', () => {
    const { api, fake } = fakeDock();
    fake.addPanel({ id: `${EMPTY}:1`, component: EMPTY });
    showInEmptyTiles(api, [flight('a', true), flight('b')]);
    expect(components(fake)).toEqual([[`${FLIGHT}:a`]]);
  });
});

describe('fillEmptyTiles', () => {
  it('fills empty tiles with hidden live flights in order, skipping exited ones', () => {
    const { api, fake } = fakeDock();
    showFlight(api, flight('shown'));
    for (const n of [1, 2, 3]) {
      fake.addPanel({ id: `${EMPTY}:${n}`, component: EMPTY, position: { direction: 'right' } });
    }
    fillEmptyTiles(api, [flight('shown'), flight('gone', true), flight('old'), flight('new')]);
    expect(components(fake)).toEqual([
      [`${FLIGHT}:shown`],
      [`${FLIGHT}:old`],
      [`${FLIGHT}:new`],
      [`${EMPTY}:${EMPTY}`],
    ]);
  });

  it('leaves the active tile active, so a flight starting in the background takes no typing', () => {
    const { api, fake } = fakeDock();
    showFlight(api, flight('typing'));
    const typing = fake.getPanel('typing');
    fake.addPanel({ id: `${EMPTY}:1`, component: EMPTY, position: { direction: 'right' } });
    typing?.api.setActive();
    fillEmptyTiles(api, [flight('typing'), flight('member')]);
    expect(fake.getPanel('member')).toBeDefined();
    expect(fake.activePanel).toBe(typing);
  });

  it('keeps an active empty tile active as the flight that fills it', () => {
    const { api, fake } = fakeDock();
    for (const n of [1, 2]) {
      fake.addPanel({ id: `${EMPTY}:${n}`, component: EMPTY, position: { direction: 'right' } });
    }
    fake.getPanel(`${EMPTY}:1`)?.api.setActive();
    fillEmptyTiles(api, [flight('a'), flight('b')]);
    expect(fake.activePanel?.id).toBe('a');
  });
});

describe('openFile and openDiff', () => {
  it("open in a tile of their own beside the flight, never on a flight's tile (#258)", () => {
    const { api, fake } = fakeDock();
    showFlight(api, flight('a'));
    openFile(api, 'a:x.ts', 'x.ts', { flightId: 'a', path: 'x.ts' });
    expect(fake.groups).toHaveLength(2);
    expect(fake.groups[0]?.panels.map((p) => p.api.component)).toEqual([FLIGHT]);
    expect(fake.groups[1]?.panels.map((p) => p.api.component)).toEqual([FILE]);
  });

  it('reuse that tile for every later file and diff, whichever tile is active', () => {
    const { api, fake } = fakeDock();
    showFlight(api, flight('a'));
    openFile(api, 'a:x.ts', 'x.ts', { flightId: 'a', path: 'x.ts' });
    fake.groups[0]?.panels[0]?.api.setActive();
    openDiff(api, 'a:y', 'y.ts', { flightId: 'a', spec: { kind: 'unstaged', path: 'y.ts' } });
    openFile(api, 'a:z.ts', 'z.ts', { flightId: 'a', path: 'z.ts' });
    expect(fake.groups).toHaveLength(2);
    expect(fake.groups[1]?.panels.map((p) => p.api.component)).toEqual([FILE, DIFF, FILE]);
  });
});

describe('placeFlight (#260)', () => {
  it("puts a hidden flight in the picked tile in place of that tile's flight", () => {
    const { api, fake } = fakeDock();
    const [a, b, c] = [flight('a'), flight('b'), flight('c')];
    showFlight(api, a);
    showFlight(api, b, { group: undefined, position: 'right' });
    const target = fake.groups[1];
    placeFlight(api, c, target as never);
    expect(components(fake)).toEqual([[`${FLIGHT}:a`], [`${FLIGHT}:c`]]);
    expect(fake.activePanel?.id).toBe('c');
  });

  it('leaves an empty tile where a shown flight came from', () => {
    const { api, fake } = fakeDock();
    const [a, b] = [flight('a'), flight('b')];
    showFlight(api, a);
    showFlight(api, b, { group: undefined, position: 'right' });
    placeFlight(api, a, fake.groups[1] as never);
    expect(components(fake)).toEqual([[`${EMPTY}:${EMPTY}`], [`${FLIGHT}:a`]]);
  });

  it('only shows a flight already in the picked tile', () => {
    const { api, fake } = fakeDock();
    const a = flight('a');
    showFlight(api, a);
    placeFlight(api, a, fake.groups[0] as never);
    expect(components(fake)).toEqual([[`${FLIGHT}:a`]]);
  });
});
