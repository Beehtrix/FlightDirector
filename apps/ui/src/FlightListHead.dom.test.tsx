// @vitest-environment jsdom
import type { FlightInfo } from '@fd/shared';
import { act, useState } from 'react';
import { describe, expect, it } from 'vitest';
import { FlightListHead } from './FlightListHead';
import { arrangeFlights, type ListChoice } from './flightList';
import { click, find, press, render } from './testDom';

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
  flight('api', { status: 'needs-you' }),
  flight('web', { status: 'working' }),
  flight('docs', { status: 'working' }),
];

/** The heading with the list it filters, holding the choice as the sidebar does. */
function List({ flights = FLIGHTS }: { flights?: FlightInfo[] }) {
  const [choice, setChoice] = useState<ListChoice>({ sort: 'start', query: '', status: null });
  const listing = arrangeFlights(flights, choice);
  return (
    <>
      <FlightListHead
        flights={flights}
        choice={choice}
        onSort={(sort) => setChoice((c) => ({ ...c, sort }))}
        onStatus={(status) => setChoice((c) => ({ ...c, status }))}
        onQuery={(query) => setChoice((c) => ({ ...c, query }))}
      />
      <ul className="shown">
        {listing.entries.map((e) => (e.group ? null : <li key={e.flight.id}>{e.flight.id}</li>))}
      </ul>
      <textarea aria-label="Elsewhere" />
    </>
  );
}

const shown = () => [...document.querySelectorAll('.shown li')].map((li) => li.textContent);
const box = () => document.querySelector<HTMLInputElement>('.flight-filter input');

/** Type into a field React controls: set the value past React's own setter, then tell it. */
function type(input: HTMLInputElement, value: string) {
  const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set;
  act(() => {
    set?.call(input, value);
    input.dispatchEvent(new Event('input', { bubbles: true }));
  });
}

describe('FlightListHead', () => {
  it('filters the list to a status on a chip click, and clears it on a second', () => {
    render(<List />);
    expect(shown()).toEqual(['api', 'web', 'docs']);
    const working = find('.chip-working');
    expect(working.textContent).toBe('2 working');
    expect(working.getAttribute('aria-pressed')).toBe('false');

    click(working);
    expect(shown()).toEqual(['web', 'docs']);
    expect(working.getAttribute('aria-pressed')).toBe('true');
    expect(working.className).toBe('status-chip chip-working on');
    expect(find('.chip-needs-you').getAttribute('aria-pressed')).toBe('false');

    click(find('.chip-needs-you'));
    expect(shown()).toEqual(['api']);

    click(find('.chip-needs-you'));
    expect(shown()).toEqual(['api', 'web', 'docs']);
  });

  it('opens the filter box on / with focus in it, and filters as you type', () => {
    render(<List />);
    expect(box()).toBeNull();
    expect(press(document.body, '/')).toBe(false);
    const input = box();
    expect(input).not.toBeNull();
    expect(document.activeElement).toBe(input);
    expect(find('.flight-filter-open').getAttribute('aria-expanded')).toBe('true');

    type(input as HTMLInputElement, 'we');
    expect(shown()).toEqual(['web']);
  });

  it('closes the box on Esc, clears the filter, and hands focus to its button', () => {
    render(<List />);
    press(document.body, '/');
    type(box() as HTMLInputElement, 'we');
    expect(shown()).toEqual(['web']);

    press(box() as HTMLInputElement, 'Escape');
    expect(box()).toBeNull();
    expect(shown()).toEqual(['api', 'web', 'docs']);
    const opener = find('.flight-filter-open');
    expect(document.activeElement).toBe(opener);
    expect(opener.getAttribute('aria-expanded')).toBe('false');
  });

  it('opens and closes the box from its button', () => {
    render(<List />);
    const opener = find('.flight-filter-open');
    click(opener);
    expect(document.activeElement).toBe(box());
    click(opener);
    expect(box()).toBeNull();
  });

  it('leaves / alone while typing elsewhere, with a modifier, and under a dialog', () => {
    render(<List />);
    expect(press(find('textarea'), '/')).toBe(true);
    expect(press(document.body, '/', { ctrlKey: true })).toBe(true);
    expect(box()).toBeNull();

    const dialog = document.createElement('div');
    dialog.setAttribute('role', 'dialog');
    document.body.append(dialog);
    try {
      expect(press(document.body, '/')).toBe(true);
      expect(box()).toBeNull();
    } finally {
      dialog.remove();
    }
    press(document.body, '/');
    expect(box()).not.toBeNull();
  });

  it('shows no sort, filter button, or chips with no flights', () => {
    render(<List flights={[]} />);
    expect(document.querySelector('.flight-sort')).toBeNull();
    expect(document.querySelector('.flight-filter-open')).toBeNull();
    expect(document.querySelector('.status-chips')).toBeNull();
  });
});
