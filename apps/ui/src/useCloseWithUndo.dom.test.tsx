// @vitest-environment jsdom
import type { FlightInfo } from '@fd/shared';
import { act } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { flightsPushed } from './pendingClose';
import { useBoard } from './store';
import { render } from './testDom';
import { type CloseWithUndo, useCloseWithUndo } from './useCloseWithUndo';

const flight = (id: string, over: Partial<FlightInfo> = {}): FlightInfo => ({
  id,
  cwd: `C:\\Users\\Jane Doe\\work\\${id}`,
  args: [],
  pid: 1,
  exit: null,
  status: 'idle',
  statusSince: 0,
  sessionId: null,
  hasConversation: false,
  muted: false,
  notice: null,
  name: id,
  color: '#4e94ce',
  worktree: null,
  stopped: false,
  crashSeen: false,
  hooksMissing: false,
  promptPending: false,
  ...over,
});

let flushers: (() => Promise<void>)[];
beforeEach(() => {
  flushers = [];
  (window as unknown as { fd: unknown }).fd = {
    onFlushCloses: (fn: () => Promise<void>) => {
      flushers.push(fn);
      return () => {
        flushers = flushers.filter((f) => f !== fn);
      };
    },
  };
});
afterEach(() => {
  useBoard.setState({ everyFlight: [], flights: [], hidden: [], undo: null, missions: [] });
});

/** Push these flights as the daemon would. */
const push = (flights: FlightInfo[]) =>
  act(() => useBoard.setState((s) => flightsPushed(s, flights)));

function Harness({
  out,
  actions,
  onError,
}: {
  out: { hook?: CloseWithUndo };
  actions: { close: (id: string) => Promise<void>; stop: (id: string) => Promise<void> };
  onError: (message: string) => void;
}) {
  const flights = useBoard((s) => s.flights);
  out.hook = useCloseWithUndo({
    api: null,
    actions,
    flights,
    list: { current: null },
    focusList: () => {},
    onError,
  });
  return null;
}

function setup() {
  const close = vi.fn(async (_id: string) => {});
  const stop = vi.fn(async (_id: string) => {});
  const onError = vi.fn();
  const out: { hook?: CloseWithUndo } = {};
  render(<Harness out={out} actions={{ close, stop }} onError={onError} />);
  const hook = () => out.hook as CloseWithUndo;
  return { close, stop, onError, hook };
}

describe('useCloseWithUndo (#304)', () => {
  it('hides a closed flight at once, and tells the daemon only when Undo is over', async () => {
    const { close, hook } = setup();
    const a = flight('a', { exit: { exitCode: 0 }, status: 'exited' });
    push([a, flight('b')]);
    act(() => hook().closeAll([a]));
    expect(useBoard.getState().flights.map((f) => f.id)).toEqual(['b']);
    expect(useBoard.getState().undo).toMatchObject({ ids: ['a'], text: 'Closed a.' });
    expect(close).not.toHaveBeenCalled();
    await act(() => hook().flushClose());
    expect(close).toHaveBeenCalledWith('a');
    expect(useBoard.getState().undo).toBeNull();
  });

  it('shows the flights again on Undo, and sends nothing', async () => {
    const { close, hook } = setup();
    const a = flight('a', { exit: { exitCode: 0 }, status: 'exited' });
    push([a]);
    act(() => hook().closeAll([a]));
    act(() => hook().undoClose());
    expect(useBoard.getState().flights.map((f) => f.id)).toEqual(['a']);
    expect(useBoard.getState().undo).toBeNull();
    await act(() => hook().flushClose());
    expect(close).not.toHaveBeenCalled();
  });

  it('sends the waiting close when another close takes its place, and when Quit asks', async () => {
    const { close, hook } = setup();
    const a = flight('a', { exit: { exitCode: 0 }, status: 'exited' });
    const b = flight('b', { exit: { exitCode: 0 }, status: 'exited' });
    push([a, b]);
    act(() => hook().closeAll([a]));
    act(() => hook().closeAll([b]));
    await vi.waitFor(() => expect(close).toHaveBeenCalledWith('a'));
    expect(useBoard.getState().undo?.ids).toEqual(['b']);
    await act(() => Promise.all(flushers.map((f) => f())));
    expect(close).toHaveBeenCalledWith('b');
  });

  it('says so when the daemon refuses a close, and shows the flight again', async () => {
    const { close, onError, hook } = setup();
    close.mockRejectedValueOnce(new Error('no such flight'));
    const a = flight('a', { exit: { exitCode: 0 }, status: 'exited' });
    push([a]);
    act(() => hook().closeAll([a]));
    await act(() => hook().flushClose());
    expect(onError).toHaveBeenCalledWith('Could not close a flight: no such flight');
    expect(useBoard.getState().flights.map((f) => f.id)).toEqual(['a']);
  });

  it('stops a batch and closes it, with one Undo, once every flight in it has exited', async () => {
    const { stop, hook } = setup();
    const a = flight('a', { status: 'done' });
    const b = flight('b', { status: 'idle' });
    push([a, b]);
    act(() => hook().stopAndClose([a, b]));
    expect(stop.mock.calls.map(([id]) => id)).toEqual(['a', 'b']);
    push([{ ...a, exit: { exitCode: 0 }, status: 'exited' }, b]);
    expect(useBoard.getState().undo).toBeNull();
    push([
      { ...a, exit: { exitCode: 0 }, status: 'exited' },
      { ...b, exit: { exitCode: 0 }, status: 'exited' },
    ]);
    expect(useBoard.getState().undo).toMatchObject({ ids: ['a', 'b'], text: 'Closed 2 flights.' });
  });

  it('leaves a flight whose stop failed out of its batch', async () => {
    const { stop, onError, hook } = setup();
    stop.mockImplementation(async (id) => {
      if (id === 'b') throw new Error('gone');
    });
    const a = flight('a', { status: 'done' });
    const b = flight('b', { status: 'done' });
    push([a, b]);
    act(() => hook().stopAndClose([a, b]));
    await vi.waitFor(() => expect(onError).toHaveBeenCalledWith('Could not stop b: gone'));
    push([{ ...a, exit: { exitCode: 0 }, status: 'exited' }, b]);
    expect(useBoard.getState().undo?.ids).toEqual(['a']);
  });
});
