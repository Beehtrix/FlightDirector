import type { FlightInfo } from '@fd/shared';
import type { DockviewApi } from 'dockview-react';
import { describe, expect, it } from 'vitest';
import { DIFF, EMPTY, FILE, FLIGHT, fillEmptyTiles, removeFlightPanels, showFlight } from './dock';

/** The subset of dockview the dock helpers use, in memory: groups of panels, one active each. */
interface FakePanel {
  id: string;
  params?: object;
  group: FakeGroup;
  api: { component: string; setActive(): void; moveTo(to: { group: FakeGroup }): void };
}
interface FakeGroup {
  panels: FakePanel[];
  activePanel: FakePanel | undefined;
}

interface AddOptions {
  id: string;
  component: string;
  params?: object;
  position?: { referenceGroup?: FakeGroup; referencePanel?: FakePanel; direction?: string };
}

function fakeDock() {
  const groups: FakeGroup[] = [];
  let activeGroup: FakeGroup | undefined;
  const activated: string[] = [];

  const newGroup = (): FakeGroup => {
    const group: FakeGroup = { panels: [], activePanel: undefined };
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
    getPanel: (id: string) => api.panels.find((p) => p.id === id),
    addPanel: (options: AddOptions) => {
      const panel: FakePanel = {
        id: options.id,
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
});

const components = (fake: ReturnType<typeof fakeDock>['fake']) =>
  fake.groups.map((g) => g.panels.map((p) => `${p.api.component}:${p.id.split(':')[0]}`));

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
    removeFlightPanels(api, 'a');
    expect(fake.groups[0]).toBe(tile);
    expect(components(fake)).toEqual([[`${EMPTY}:${EMPTY}`], [`${FLIGHT}:b`]]);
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
});
