import type { FlightInfo } from '@fd/shared';
import { describe, expect, it } from 'vitest';
import {
  directFlightActions,
  flightActionGroups,
  missionActionGroups,
  shortcutAction,
} from './rowActions';

const flight = (over: Partial<FlightInfo> = {}): FlightInfo => ({
  id: 'f1',
  cwd: 'C:\\Users\\Jane Doe\\shop',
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
const loose = { popped: false, inMission: false };
const exit = { exitCode: 0 };
const worktree = {
  repo: 'C:/Users/Jane Doe/shop',
  path: 'C:/Users/Jane Doe/.flights/shop/api',
  branch: 'fd/api',
};
const ids = (groups: { id: string }[][]) => groups.map((g) => g.map((a) => a.id));

describe('flightActionGroups', () => {
  it('gives a running flight Pop out, then Rename and Mute, with Stop last', () => {
    expect(ids(flightActionGroups(flight(), loose))).toEqual([
      ['popOut'],
      ['rename', 'mute'],
      ['stop'],
    ]);
  });

  it('offers Unmute for a muted flight and no Pop out for one already popped out', () => {
    const groups = flightActionGroups(flight({ muted: true }), { ...loose, popped: true });
    expect(ids(groups)).toEqual([['rename', 'mute'], ['stop']]);
    expect(groups[0]?.[1]).toMatchObject({ label: 'Unmute', pressed: true });
  });

  it('offers Send first prompt only while hooks are missing and the prompt waits', () => {
    const waiting = flight({ hooksMissing: true, promptPending: true });
    expect(ids(flightActionGroups(waiting, loose))[0]).toEqual(['sendPrompt', 'popOut']);
    const curl = flight({ sessionStartMissing: true, promptPending: true });
    expect(ids(flightActionGroups(curl, loose))[0]).toEqual(['sendPrompt', 'popOut']);
    expect(ids(flightActionGroups(flight({ promptPending: true }), loose))[0]).toEqual(['popOut']);
  });

  it('gives an exited flight Resume with a conversation, Start again without, and Close last', () => {
    const resumable = flight({ exit, hasConversation: true, sessionId: 's1' });
    expect(ids(flightActionGroups(resumable, loose))).toEqual([['resume'], ['rename'], ['close']]);
    expect(ids(flightActionGroups(flight({ exit }), loose))).toEqual([
      ['restart'],
      ['rename'],
      ['close'],
    ]);
  });

  it('adds Remove worktree after Close, and only Close once the worktree is gone', () => {
    const exited = flight({ exit, worktree });
    expect(ids(flightActionGroups(exited, loose)).at(-1)).toEqual(['close', 'removeWorktree']);
    const removed = flight({ exit, worktree, worktreeRemoved: true });
    expect(ids(flightActionGroups(removed, loose))).toEqual([
      ['rename'],
      ['close', 'removeWorktree'],
    ]);
  });

  it("keeps a mission flight's name", () => {
    const at = { popped: false, inMission: true };
    expect(ids(flightActionGroups(flight(), at))).toEqual([['popOut'], ['mute'], ['stop']]);
    expect(ids(flightActionGroups(flight({ exit }), at))).toEqual([['restart'], ['close']]);
  });
});

describe('directFlightActions', () => {
  it('keeps Stop on a running flight and Resume or Start again on an exited one', () => {
    const direct = (f: FlightInfo) =>
      directFlightActions(flightActionGroups(f, loose)).map((a) => a.id);
    expect(direct(flight())).toEqual(['stop']);
    expect(direct(flight({ exit, hasConversation: true, sessionId: 's1' }))).toEqual(['resume']);
    expect(direct(flight({ exit }))).toEqual(['restart']);
    expect(direct(flight({ exit, worktree, worktreeRemoved: true }))).toEqual([]);
  });
});

describe('shortcutAction', () => {
  it('renames with F2, unless the flight is in a mission', () => {
    expect(shortcutAction(flightActionGroups(flight(), loose), 'F2')).toBe('rename');
    expect(
      shortcutAction(flightActionGroups(flight(), { popped: false, inMission: true }), 'F2'),
    ).toBeNull();
  });

  it('closes with Delete only a flight that has ended', () => {
    expect(shortcutAction(flightActionGroups(flight({ exit }), loose), 'Delete')).toBe('close');
    expect(shortcutAction(flightActionGroups(flight(), loose), 'Delete')).toBeNull();
  });

  it('has no other keys', () => {
    expect(shortcutAction(flightActionGroups(flight({ exit }), loose), 'Backspace')).toBeNull();
  });
});

describe('missionActionGroups', () => {
  const working = { phase: 'working' as const, base: 'main' };
  const landed = { phase: 'landed' as const, base: 'main' };

  it('offers Abandon until the mission is over', () => {
    const groups = missionActionGroups(working, { collapsed: false, closable: 2 });
    expect(ids(groups)).toEqual([['open', 'collapse'], ['abandon']]);
    expect(groups[0]?.[1]?.label).toBe('Collapse');
    expect(
      ids(
        missionActionGroups({ ...working, phase: 'stopped' }, { collapsed: false, closable: 0 }),
      ).at(-1),
    ).toEqual(['abandon']);
  });

  it('offers Close mission once it is over and has exited flights', () => {
    const groups = missionActionGroups(landed, { collapsed: true, closable: 3 });
    expect(ids(groups)).toEqual([['open', 'collapse'], ['close']]);
    expect(groups[0]?.[1]?.label).toBe('Show flights');
    expect(ids(missionActionGroups(landed, { collapsed: true, closable: 0 }))).toEqual([
      ['open', 'collapse'],
    ]);
    expect(
      ids(missionActionGroups({ ...landed, phase: 'abandoned' }, { collapsed: true, closable: 1 })),
    ).toEqual([['open', 'collapse'], ['close']]);
  });
});
