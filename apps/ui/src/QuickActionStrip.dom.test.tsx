// @vitest-environment jsdom
import type { FlightInfo, QuickAction, RepeatState } from '@fd/shared';
import { act } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { RepeatApi } from './daemon';
import { QuickActionStrip, RepeatLine } from './QuickActionStrip';
import { useBoard } from './store';
import { click, render } from './testDom';

const OFF: RepeatState = { repeat: null, pending: null, paused: null, nextAt: null, lastAt: null };
let api: { [K in keyof RepeatApi]: ReturnType<typeof vi.fn<RepeatApi[K]>> };

const flight = (id: string, cwd: string): FlightInfo =>
  ({ id, cwd, status: 'idle', exit: null, worktree: null, name: id }) as unknown as FlightInfo;

beforeEach(() => {
  const answer = async () => OFF;
  api = {
    set: vi.fn(answer),
    stop: vi.fn(answer),
    confirm: vi.fn(answer),
    resume: vi.fn(answer),
  };
  useBoard.setState({
    settings: {},
    assistantRepeat: OFF,
    repeatApi: api,
    flights: [flight('a', 'D:\\api'), flight('b', 'D:\\web')],
  });
});

function show(onRun = vi.fn<(action: QuickAction) => void>()) {
  const view = render(<QuickActionStrip onRun={onRun} />);
  const button = (text: string) =>
    [...view.host.querySelectorAll('button')].find((b) => b.textContent?.trim() === text);
  const item = (text: string) =>
    [...document.querySelectorAll<HTMLElement>('[role="menuitem"]')].find(
      (b) => b.textContent?.trim() === text,
    );
  return { ...view, onRun, button, item };
}

describe('the quick action strip', () => {
  it('shows one button per group, each opening a menu of its actions', () => {
    const { button, item, onRun } = show();
    for (const group of ['Board', 'Wrap up', 'Issues', 'Missions', 'Upkeep']) {
      expect([group, button(group)?.getAttribute('aria-haspopup')]).toEqual([group, 'menu']);
    }
    expect(button('Yours')).toBeUndefined();
    click(button('Board') as HTMLElement);
    click(item('What needs me?') as HTMLElement);
    expect(onRun).toHaveBeenCalledWith(expect.objectContaining({ id: 'needs-me' }));
  });

  it("puts the user's own actions in their group, or Yours", () => {
    useBoard.setState({
      settings: {
        assistant: {
          quickActions: [
            { name: 'Standup', prompt: 'Write my standup.' },
            { name: 'Triage mine', prompt: 'Triage.', group: 'Issues' },
          ],
        },
      },
    });
    const { button, item } = show();
    click(button('Yours') as HTMLElement);
    expect(item('Standup')).toBeDefined();
    click(button('Issues') as HTMLElement);
    expect(item('Triage mine')).toBeDefined();
  });

  it('sets a repeat from Repeat...: an action, how often, and a repo when it needs one', async () => {
    const { host, button } = show();
    click(button('Repeat...') as HTMLElement);
    const form = () => host.querySelector('.repeat-form') as HTMLElement;
    const select = (label: string) =>
      form().querySelector<HTMLSelectElement>(`select[aria-label="${label}"]`) as HTMLSelectElement;
    const pick = (label: string, value: string) =>
      act(() => {
        const el = select(label);
        el.value = value;
        el.dispatchEvent(new Event('change', { bubbles: true }));
      });
    // Only actions that can repeat are offered.
    const offered = [...select('Quick action to repeat').options].map((o) => o.value);
    expect(offered).toContain('whats-next');
    expect(offered).not.toContain('mission');
    pick('Quick action to repeat', 'whats-next');
    pick('Every', '15');
    expect(form().querySelector('select[aria-label="Repo"]')).toBeNull();
    await act(async () => click(button('Start repeating') as HTMLElement));
    expect(api.set).toHaveBeenCalledWith({ action: 'whats-next', minutes: 15 });

    click(button('Repeat...') as HTMLElement);
    pick('Quick action to repeat', 'issues-next');
    const repos = [...select('Repo').options].map((o) => o.value);
    expect(repos).toEqual(['D:\\api', 'D:\\web']);
    pick('Repo', 'D:\\web');
    await act(async () => click(button('Start repeating') as HTMLElement));
    expect(api.set).toHaveBeenLastCalledWith({
      action: 'issues-next',
      minutes: 15,
      repo: 'D:\\web',
    });
  });

  it('is protected from window control, menus included', () => {
    const view = render(
      <div data-assistant-protected>
        <QuickActionStrip onRun={() => {}} />
      </div>,
    );
    const board = [...view.host.querySelectorAll('button')].find(
      (b) => b.textContent === 'Board',
    ) as HTMLElement;
    click(board);
    const items = document.querySelectorAll('[role="menuitem"]');
    expect(items.length).toBeGreaterThan(0);
    for (const el of items) expect(el.closest('[data-assistant-protected]')).not.toBeNull();
  });
});

describe('the repeat line', () => {
  it('shows nothing while nothing repeats', () => {
    expect(render(<RepeatLine />).host.textContent).toBe('');
  });

  it('says what repeats, how often, and when next, with Stop', async () => {
    const now = Date.now();
    useBoard.setState({
      assistantRepeat: {
        ...OFF,
        repeat: { action: 'whats-next', minutes: 15 },
        nextAt: now + 6 * 60_000,
      },
    });
    const { host } = render(<RepeatLine />);
    expect(host.textContent).toMatch(/Repeats "What's next\?" every 15 min/);
    expect(host.textContent).toMatch(/next in 6 min/);
    await act(async () => click(host.querySelector('button') as HTMLElement));
    expect(api.stop).toHaveBeenCalledTimes(1);
  });

  it('says why it is paused, with Resume', async () => {
    useBoard.setState({
      assistantRepeat: {
        ...OFF,
        repeat: { action: 'whats-next', minutes: 15 },
        paused: "the Assistant's last check ended on an error: Usage limit reached",
      },
    });
    const { host } = render(<RepeatLine />);
    expect(host.textContent).toMatch(/Paused: .*Usage limit reached/);
    const resume = [...host.querySelectorAll('button')].find((b) => b.textContent === 'Resume');
    await act(async () => click(resume as HTMLElement));
    expect(api.resume).toHaveBeenCalledTimes(1);
  });
});
