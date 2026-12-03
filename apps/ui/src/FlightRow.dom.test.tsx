// @vitest-environment jsdom
import type { FlightInfo } from '@fd/shared';
import { useState } from 'react';
import { describe, expect, it, vi } from 'vitest';
import type { DaemonClient } from './client';
import { FlightRow } from './FlightRow';
import { arrangeFlights, ENDED_ROW, flightRowKey, listRows } from './flightList';
import { useListKeys } from './listKeys';
import { click, find, press, render } from './testDom';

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
  ...over,
});

const FLIGHTS = [
  flight('api', { status: 'needs-you', notice: 'Claude needs your permission to use Bash' }),
  flight('web'),
  flight('old', { status: 'exited', exit: { exitCode: 0 }, stopped: true }),
];

const client = { setName: vi.fn() } as unknown as DaemonClient;
const nothing = () => {};

/** The flight list as the sidebar builds it: rows, an Ended group, and the list's keys. */
function List({
  flights = FLIGHTS,
  onClose = nothing,
}: {
  flights?: FlightInfo[];
  onClose?: (flight: FlightInfo) => void;
}) {
  const [endedOpen, setEndedOpen] = useState(true);
  const listing = arrangeFlights(flights, { sort: 'start', query: '', status: null });
  const keys = useListKeys(
    listRows(listing, { mission: () => null, endedOpen, filtered: false }),
    () => setEndedOpen((open) => !open),
  );
  const row = (f: FlightInfo) => (
    <FlightRow
      key={f.id}
      flight={f}
      api={null}
      client={client}
      rowKey={flightRowKey(f.id)}
      tabStop={keys.tabStop === flightRowKey(f.id)}
      onRemoveWorktree={nothing}
      onStop={nothing}
      onResume={nothing}
      onRestart={nothing}
      onClose={onClose}
    />
  );
  return (
    <ul
      className="flights"
      ref={keys.list}
      onKeyDown={keys.onKeyDown}
      onFocus={keys.onFocus}
      onBlur={keys.onBlur}
    >
      {listing.entries.map((e) => (e.group ? null : row(e.flight)))}
      {listing.ended.length > 0 && (
        <li>
          <button
            type="button"
            data-row={ENDED_ROW}
            tabIndex={keys.tabStop === ENDED_ROW ? 0 : -1}
            aria-expanded={endedOpen}
          >
            Ended
          </button>
          {endedOpen && <ul>{listing.ended.map(row)}</ul>}
        </li>
      )}
    </ul>
  );
}

const rowOf = (id: string) => find(`[data-row="flight:${id}"]`);
const ended = () => find(`[data-row="${ENDED_ROW}"]`);
const focused = () => (document.activeElement as HTMLElement | null)?.dataset.row;
const tabStops = () =>
  [...document.querySelectorAll<HTMLElement>('.flights button, .flights input')]
    .filter((el) => el.tabIndex === 0)
    .map((el) => el.dataset.row);
const key = (name: string) => press(document.activeElement as HTMLElement, name);

describe('the flight list by keyboard', () => {
  it('is one tab stop: the first row, and none of the buttons on the rows', () => {
    render(<List />);
    expect(tabStops()).toEqual(['flight:api']);
  });

  it('moves between rows with Up and Down, and to the ends with Home and End', () => {
    render(<List />);
    click(rowOf('api'));
    expect(key('ArrowDown')).toBe(false);
    expect(focused()).toBe('flight:web');
    key('ArrowDown');
    expect(focused()).toBe(ENDED_ROW);
    key('End');
    expect(focused()).toBe('flight:old');
    // The last row: Down has nowhere to go and is left alone.
    expect(key('ArrowDown')).toBe(true);
    key('Home');
    expect(focused()).toBe('flight:api');
    key('ArrowUp');
    expect(focused()).toBe('flight:api');
  });

  it('makes the row focus was on last the tab stop', () => {
    render(<List />);
    click(rowOf('web'));
    expect(tabStops()).toEqual(['flight:web']);
    key('ArrowDown');
    expect(tabStops()).toEqual([ENDED_ROW]);
  });

  it('closes the Ended group with Left and opens it with Right', () => {
    render(<List />);
    click(ended());
    key('ArrowLeft');
    expect(ended().getAttribute('aria-expanded')).toBe('false');
    expect(document.querySelector('[data-row="flight:old"]')).toBeNull();
    expect(focused()).toBe(ENDED_ROW);
    key('ArrowRight');
    expect(ended().getAttribute('aria-expanded')).toBe('true');
    // Open, Right goes to its first flight, and Left from there back to the heading.
    key('ArrowRight');
    expect(focused()).toBe('flight:old');
    key('ArrowLeft');
    expect(focused()).toBe(ENDED_ROW);
  });

  it('renames with F2, and keeps the arrow keys for the name while it is typed', () => {
    render(<List />);
    click(rowOf('web'));
    expect(key('F2')).toBe(false);
    const input = find<HTMLInputElement>('input[aria-label="Flight name"]');
    expect(document.activeElement).toBe(input);
    expect(key('ArrowDown')).toBe(true);
    expect(key('Delete')).toBe(true);
    expect(document.activeElement).toBe(input);
    key('Escape');
    expect(focused()).toBe('flight:web');
  });

  it('closes an ended flight with Delete, and leaves a running one alone', () => {
    const onClose = vi.fn();
    render(<List onClose={onClose} />);
    click(rowOf('web'));
    expect(key('Delete')).toBe(true);
    expect(onClose).not.toHaveBeenCalled();
    click(rowOf('old'));
    expect(key('Delete')).toBe(false);
    expect(onClose).toHaveBeenCalledExactlyOnceWith(FLIGHTS[2]);
  });

  it('moves focus to the row that takes the place of one that was closed', () => {
    const { rerender } = render(<List />);
    click(rowOf('old'));
    rerender(<List flights={FLIGHTS.slice(0, 2)} />);
    expect(focused()).toBe('flight:web');
    expect(tabStops()).toEqual(['flight:web']);
  });

  it('opens the row menu with the Menu key and hands focus back on Esc', () => {
    render(<List />);
    click(rowOf('web'));
    key('ContextMenu');
    expect(find('[role="menu"]').getAttribute('aria-label')).toBe('Actions for web');
    key('Escape');
    expect(document.querySelector('[role="menu"]')).toBeNull();
    expect(focused()).toBe('flight:web');
  });

  it('is a list whose rows say their status in their names', () => {
    render(<List />);
    const row = rowOf('api');
    expect(row.closest('li')?.parentElement?.tagName).toBe('UL');
    expect(row.getAttribute('aria-label')).toMatch(
      /^api, needs you for .+, Claude needs your permission to use Bash, hidden$/,
    );
    expect(rowOf('old').getAttribute('aria-label')).toMatch(/^old, stopped for .+, hidden$/);
  });
});
