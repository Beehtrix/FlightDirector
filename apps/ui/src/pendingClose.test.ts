import type { FlightInfo } from '@fd/shared';
import { describe, expect, it } from 'vitest';
import {
  type CloseState,
  clearExitedTitle,
  closedText,
  closeFailed,
  closeHidden,
  closeSent,
  closeUndone,
  flightsPushed,
  keepUnchanged,
} from './pendingClose';

const flight = (id: string, over: Partial<FlightInfo> = {}): FlightInfo => ({
  id,
  cwd: `C:\\Users\\Jane Doe\\work\\${id}`,
  args: [],
  pid: 1,
  exit: { exitCode: 0 },
  status: 'exited',
  statusSince: 0,
  sessionId: null,
  hasConversation: false,
  muted: false,
  notice: null,
  name: null,
  color: '#4e94ce',
  worktree: null,
  stopped: true,
  crashSeen: false,
  hooksMissing: false,
  promptPending: false,
  ...over,
});
const tree = { repo: 'C:\\work\\shop', path: 'C:\\work\\.flights\\shop\\api', branch: 'fd/api' };

const [api, web, docs] = [flight('api'), flight('web'), flight('docs')] as const;
const start = (all: FlightInfo[]): CloseState =>
  flightsPushed({ everyFlight: [], flights: [], hidden: [], undo: null }, all);
const ids = (s: CloseState) => s.flights.map((f) => f.id);

describe('keepUnchanged (#294)', () => {
  it('keeps the objects of unchanged flights, and the list when nothing changed', () => {
    const before = [api, web];
    const same = [{ ...api }, { ...web }];
    expect(keepUnchanged(before, same)).toBe(before);
    const changed = keepUnchanged(before, [{ ...api }, { ...web, status: 'working' as const }]);
    expect(changed).not.toBe(before);
    expect(changed[0]).toBe(api);
    expect(changed[1]).toMatchObject({ id: 'web', status: 'working' });
    expect(keepUnchanged(before, [{ ...api }])).toEqual([api]);
    expect(keepUnchanged(before, [{ ...web }, { ...api }])).toEqual([web, api]);
  });

  it('leaves the store as it was when a push changes nothing', () => {
    const s = start([api, web]);
    const again = flightsPushed(s, [{ ...api }, { ...web }]);
    expect(again.flights).toBe(s.flights);
    expect(again.everyFlight).toBe(s.everyFlight);
  });
});

describe('closedText', () => {
  it('names one flight, and counts several', () => {
    expect(closedText([api])).toBe('Closed api.');
    expect(closedText([flight('api', { name: 'Checkout API' })])).toBe('Closed Checkout API.');
    expect(closedText([api, web, docs])).toBe('Closed 3 flights.');
  });

  it('says when worktrees stay on disk, but not for one already removed', () => {
    expect(closedText([flight('api', { worktree: tree })])).toBe('Closed api. Its worktree stays.');
    expect(closedText([flight('api', { worktree: tree, worktreeRemoved: true })])).toBe(
      'Closed api.',
    );
    expect(closedText([flight('api', { worktree: tree }), web])).toBe(
      'Closed 2 flights. 1 worktree stays.',
    );
    expect(
      closedText([flight('api', { worktree: tree }), flight('web', { worktree: tree }), docs]),
    ).toBe('Closed 3 flights. 2 worktrees stay.');
  });

  it('does not say an ended mission’s worktrees stay: the daemon is removing them', () => {
    const member = (id: string, mission: string) =>
      flight(id, { worktree: tree, constellation: { id: mission, name: mission } });
    const crew = [member('api', 'm1'), member('web', 'm1')];
    expect(closedText(crew, ['m1'])).toBe('Closed 2 flights.');
    // A mission still going keeps its worktrees, and so does a flight in no mission.
    expect(closedText(crew, ['m2'])).toBe('Closed 2 flights. 2 worktrees stay.');
    expect(closedText([...crew, flight('docs', { worktree: tree })], ['m1'])).toBe(
      'Closed 3 flights. 1 worktree stays.',
    );
  });
});

describe('clearExitedTitle (#238)', () => {
  it('says which worktrees stay, leaving out removed ones and an ended mission’s', () => {
    const member = flight('api', { worktree: tree, constellation: { id: 'm1', name: 'm1' } });
    expect(clearExitedTitle([docs], [])).toBe('Remove every exited flight from the list.');
    expect(clearExitedTitle([member], ['m1'])).toBe('Remove every exited flight from the list.');
    expect(clearExitedTitle([flight('web', { worktree: tree, worktreeRemoved: true })], [])).toBe(
      'Remove every exited flight from the list.',
    );
    expect(clearExitedTitle([member, flight('web', { worktree: tree })], [])).toBe(
      'Remove every exited flight from the list. 2 worktrees and their branches stay.',
    );
    expect(clearExitedTitle([member, flight('web', { worktree: tree })], ['m1'])).toBe(
      'Remove every exited flight from the list. 1 worktree and its branch stay.',
    );
  });
});

describe('close with Undo', () => {
  it('hides a closed flight at once and offers Undo for it', () => {
    const s = closeHidden(start([api, web, docs]), [web]);
    expect(ids(s)).toEqual(['api', 'docs']);
    expect(s.undo).toEqual({ ids: ['web'], text: 'Closed web.' });
    // The daemon still has it: nothing was sent.
    expect(s.everyFlight).toHaveLength(3);
  });

  it('shows the flights again on Undo, where they were in the list', () => {
    const s = closeUndone(closeHidden(start([api, web, docs]), [web, api]));
    expect(ids(s)).toEqual(['api', 'web', 'docs']);
    expect(s.hidden).toEqual([]);
    expect(s.undo).toBeNull();
  });

  it('keeps the flights hidden once their close is sent, until the daemon drops them', () => {
    const sent = closeSent(closeHidden(start([api, web]), [web]));
    expect(sent.undo).toBeNull();
    expect(ids(sent)).toEqual(['api']);
    // A push that still has the flight (the close has not been handled yet) does not show it.
    expect(ids(flightsPushed(sent, [api, web]))).toEqual(['api']);
    const gone = flightsPushed(sent, [api]);
    expect(ids(gone)).toEqual(['api']);
    expect(gone.hidden).toEqual([]);
  });

  it('hides nothing more on Undo than the batch that waits', () => {
    const first = closeSent(closeHidden(start([api, web, docs]), [api]));
    const second = closeHidden(first, [web]);
    expect(second.undo).toEqual({ ids: ['web'], text: 'Closed web.' });
    const undone = closeUndone(second);
    // The first close was sent: Undo brings back only the second.
    expect(ids(undone)).toEqual(['web', 'docs']);
  });

  it('does not offer Undo twice for a flight that is hidden already', () => {
    const s = closeHidden(start([api, web]), [web]);
    expect(closeHidden(s, [web])).toBe(s);
  });

  it('shows a flight again when the daemon refused to close it', () => {
    const sent = closeSent(closeHidden(start([api, web]), [api, web]));
    const s = closeFailed(sent, 'web');
    expect(ids(s)).toEqual(['web']);
    expect(s.hidden).toEqual(['api']);
    expect(closeFailed(s, 'web')).toBe(s);
  });

  it('drops a flight that left the daemon another way from what waits on Undo', () => {
    const s = flightsPushed(closeHidden(start([api, web, docs]), [api, web]), [web, docs]);
    expect(s.undo).toEqual({ ids: ['web'], text: 'Closed 2 flights.' });
    expect(s.hidden).toEqual(['web']);
    // Once none of them is left, the Undo line goes.
    expect(flightsPushed(s, [docs]).undo).toBeNull();
  });

  it('shows the daemon news about the other flights while one waits', () => {
    const s = flightsPushed(closeHidden(start([api, web]), [web]), [
      flight('api', { name: 'renamed' }),
      web,
      docs,
    ]);
    expect(s.flights.map((f) => f.name ?? f.id)).toEqual(['renamed', 'docs']);
  });

  it('has nothing to undo or send when nothing waits', () => {
    const s = start([api]);
    expect(closeUndone(s)).toBe(s);
    expect(closeSent(s)).toBe(s);
    expect(closeHidden(s, [])).toBe(s);
  });
});
