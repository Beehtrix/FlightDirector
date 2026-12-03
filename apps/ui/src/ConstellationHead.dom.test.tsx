// @vitest-environment jsdom
import type { FlightInfo, MissionInfo } from '@fd/shared';
import type { ComponentProps } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ConstellationHead } from './ConstellationHead';
import { useBoard } from './store';
import { click, find, render } from './testDom';

const ID = '11111111-1111-4111-8111-111111111111';

const mission = (over: Partial<MissionInfo> = {}): MissionInfo => ({
  id: ID,
  name: 'Checkout',
  goal: 'Add refunds',
  repo: 'C:\\Users\\Jane Doe\\work\\shop',
  base: 'main',
  directorId: 'd1',
  cap: 4,
  phase: 'working',
  plan: null,
  approved: true,
  started: [{ name: 'api', flightId: 'a1' }],
  owners: [],
  permissions: [],
  createdAt: 0,
  landedAt: null,
  ...over,
});

const flight = (id: string, over: Partial<FlightInfo> = {}): FlightInfo => ({
  id,
  cwd: `C:\\Users\\Jane Doe\\work\\${id}`,
  args: [],
  pid: 1,
  exit: null,
  status: 'working',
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
  constellation: { id: ID, name: 'Checkout' },
  ...over,
});

type Props = ComponentProps<typeof ConstellationHead>;

function head(over: Partial<Props> = {}, missions: MissionInfo[] = [mission()]) {
  useBoard.setState({ missions });
  const props: Props = {
    constellation: { id: ID, name: 'Checkout' },
    base: 'main',
    members: [flight('d1'), flight('a1')],
    overlaps: new Map(),
    onApprovePlan: async () => {},
    onChangePlan: async () => {},
    onAnswerPermission: async () => {},
    onOpenMission: vi.fn(),
    collapsed: false,
    onToggleCollapsed: vi.fn(),
    onCloseMission: vi.fn(),
    tabStop: false,
    ...over,
  };
  render(<ConstellationHead {...props} />);
  return props;
}

afterEach(() => useBoard.setState({ missions: [] }));

describe('ConstellationHead', () => {
  it('gives a collapsed mission both the heading and the collapsed class', () => {
    head({ collapsed: true });
    const el = find('.constellation-head');
    // Two classes, not one run together: a missing space once left the heading unstyled.
    expect([...el.classList]).toEqual(['constellation-head', 'collapsed']);
    expect(find('.collapsed-phase').textContent).toBe('The crew is working');
    // Collapsed is one line: the phase line and the status row below it are gone.
    expect(document.querySelector('.mission-phase')).toBeNull();
    expect(document.querySelector('.constellation-status')).toBeNull();
  });

  it('marks a collapsed mission that has a flight waiting on you', () => {
    head({ collapsed: true, members: [flight('d1'), flight('a1', { status: 'needs-you' })] });
    expect([...find('.constellation-head').classList]).toEqual([
      'constellation-head',
      'collapsed',
      'needs-you',
    ]);
    expect(find('.collapsed-needs').textContent).toBe('1 needs you');
  });

  it('shows an open mission with its phase below and no collapsed class', () => {
    head();
    expect([...find('.constellation-head').classList]).toEqual(['constellation-head']);
    expect(find('.mission-phase').textContent).toBe('The crew is working');
    expect(find('.constellation-base').textContent).toBe('on main');
  });

  it('says on its toggle whether the flights are shown, and toggles on a click', () => {
    const open = head();
    const toggle = find<HTMLButtonElement>('.mission-toggle');
    expect(toggle.getAttribute('aria-expanded')).toBe('true');
    expect(toggle.getAttribute('aria-label')).toBe('Checkout: hide its flights');
    click(toggle);
    expect(open.onToggleCollapsed).toHaveBeenCalledOnce();
  });

  it('says a collapsed mission is not expanded', () => {
    head({ collapsed: true });
    const toggle = find('.mission-toggle');
    expect(toggle.getAttribute('aria-expanded')).toBe('false');
    expect(toggle.getAttribute('aria-label')).toBe('Checkout: show its flights');
  });

  it('turns the toggle off, and drops Collapse from the menu, while the list is filtered', () => {
    head({ onToggleCollapsed: null });
    expect(find<HTMLButtonElement>('.mission-toggle').disabled).toBe(true);
    click(find('.row-more'));
    expect([...document.querySelectorAll('[role="menuitem"]')].map((i) => i.textContent)).toEqual([
      'Open mission view',
      'Abandon mission...',
    ]);
  });

  it('opens the mission view from its name and from its menu', () => {
    const props = head();
    click(find('.mission-open'));
    expect(props.onOpenMission).toHaveBeenLastCalledWith(ID, 'Checkout');

    const more = find('.row-more');
    expect(more.getAttribute('aria-expanded')).toBe('false');
    click(more);
    expect(more.getAttribute('aria-expanded')).toBe('true');
    click(find('[role="menuitem"]:first-child', find('[role="menu"] [role="group"]:first-child')));
    expect(props.onOpenMission).toHaveBeenCalledTimes(2);
    expect(document.querySelector('[role="menu"]')).toBeNull();
    expect(document.activeElement).toBe(more);
  });

  it('offers Close mission once it has landed and has exited flights', () => {
    const props = head(
      { members: [flight('d1'), flight('a1', { status: 'exited', exit: { exitCode: 0 } })] },
      [mission({ phase: 'landed', landedAt: 1 })],
    );
    click(find('.mission-close'));
    expect(props.onCloseMission).toHaveBeenCalledExactlyOnceWith(ID);
  });

  it("makes a mission's name the heading's only tab stop, and names it with its phase", () => {
    head({ tabStop: true });
    const name = find('.mission-open');
    expect(name.tabIndex).toBe(0);
    expect(name.dataset.row).toBe(`mission:${ID}`);
    expect(name.getAttribute('aria-label')).toBe(
      'Mission Checkout, The crew is working, 2 flights, expanded',
    );
    const stops = [...document.querySelectorAll<HTMLElement>('.constellation-head button')].filter(
      (b) => b.tabIndex === 0,
    );
    expect(stops).toEqual([name]);
  });

  it('leaves the tab stop to another row of the list', () => {
    head();
    expect(find('.mission-open').tabIndex).toBe(-1);
  });

  it('shows a constellation without a mission as a plain heading', () => {
    head({}, []);
    expect([...find('.constellation-head').classList]).toEqual(['constellation-head']);
    expect(document.querySelector('.mission-toggle')).toBeNull();
    expect(document.querySelector('.row-more')).toBeNull();
    expect(find('.constellation-name').tagName).toBe('SPAN');
  });
});
