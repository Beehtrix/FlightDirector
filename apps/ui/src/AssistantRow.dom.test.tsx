// @vitest-environment jsdom
import type { FlightInfo, PermissionCard } from '@fd/shared';
import { describe, expect, it, vi } from 'vitest';
import { AssistantRow } from './AssistantRow';
import type { AssistantRowState } from './assistant';
import { click, render } from './testDom';

const flight = (over: Partial<FlightInfo> = {}): FlightInfo => ({
  id: 'helper',
  cwd: 'C:\\Users\\Jane Doe\\AppData\\Roaming\\FlightDirector\\assistant',
  args: [],
  pid: 1,
  exit: null,
  status: 'idle',
  statusSince: 0,
  sessionId: null,
  hasConversation: false,
  muted: false,
  notice: null,
  name: 'Assistant',
  color: '#9aa3ad',
  worktree: null,
  stopped: false,
  crashSeen: false,
  hooksMissing: false,
  promptPending: false,
  role: 'assistant',
  ...over,
});

function show(
  state: AssistantRowState,
  at: { flight?: FlightInfo | null; cards?: PermissionCard[] } = {},
) {
  const on = { show: vi.fn(), start: vi.fn(), stop: vi.fn(), signIn: vi.fn() };
  const view = render(
    <AssistantRow
      state={state}
      flight={at.flight === undefined ? flight() : at.flight}
      cards={at.cards ?? []}
      shown={false}
      hotkey="Ctrl+Alt+F11"
      onShow={on.show}
      onStart={on.start}
      onStop={on.stop}
      onSignIn={on.signIn}
      onAnswer={async () => {}}
    />,
  );
  const button = (text: string) =>
    [...view.host.querySelectorAll('button')].find((b) => b.textContent?.trim() === text);
  return { ...view, on, button };
}

describe('AssistantRow', () => {
  it('shows nothing while the Assistant is off', () => {
    expect(show('off').host.querySelector('.assistant-row')).toBeNull();
  });

  it('opens its tile and offers Stop while it runs', () => {
    const { host, on, button } = show('running');
    const open = host.querySelector('.assistant-open') as HTMLElement;
    expect(open.textContent).toContain('Assistant');
    expect(open.textContent).toContain('idle');
    click(open);
    expect(on.show).toHaveBeenCalledTimes(1);
    click(button('Stop') as HTMLElement);
    expect(on.stop).toHaveBeenCalledTimes(1);
    expect(button('Start Assistant')).toBeUndefined();
  });

  it('offers Start Assistant once it has exited or before it has started', () => {
    for (const state of ['stopped', 'notStarted'] as const) {
      const { host, on, button } = show(state, {
        flight: state === 'stopped' ? flight({ exit: { exitCode: 0 }, status: 'exited' }) : null,
      });
      expect(host.querySelector('.assistant-open')).toBeNull();
      click(button('Start Assistant') as HTMLElement);
      expect(on.start).toHaveBeenCalledTimes(1);
      expect(button('Stop')).toBeUndefined();
    }
  });

  it('offers the sign-in when Claude Code is signed out', () => {
    const { host, on, button } = show('signedOut', { flight: null });
    expect(host.textContent).toContain('Sign in to Claude Code to start it');
    click(button('Sign in') as HTMLElement);
    expect(on.signIn).toHaveBeenCalledTimes(1);
    expect(button('Start Assistant')).toBeUndefined();
  });

  it('keeps its own permission cards under its row', () => {
    const card: PermissionCard = {
      id: 'c1',
      flightId: 'helper',
      member: 'Assistant',
      tool: 'Bash',
      summary: 'dir',
      askedAt: 0,
    };
    const { host } = show('running', { cards: [card] });
    const cards = host.querySelector('.assistant-row .permission-cards');
    expect(cards?.getAttribute('aria-label')).toBe('Assistant: permissions waiting on you');
    expect(cards?.textContent).toContain('Bash');
  });
});
