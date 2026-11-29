import type { FlightInfo } from '@fd/shared';
import { type KeyboardEvent, useEffect, useMemo, useRef, useState } from 'react';
import { rankFlights } from './fuzzy';
import { flightTitle } from './layout';
import { STATUS_LABEL, StatusDot } from './StatusDot';
import { useBoard } from './store';

/** Find a flight by typing part of its folder name or path; Enter jumps to it. */
export function Switcher({
  onPick,
  onClose,
}: {
  onPick: (flight: FlightInfo) => void;
  onClose: () => void;
}) {
  const flights = useBoard((s) => s.flights);
  const [query, setQuery] = useState('');
  const [index, setIndex] = useState(0);
  const input = useRef<HTMLInputElement>(null);
  const results = useMemo(() => rankFlights(flights, query), [flights, query]);

  useEffect(() => input.current?.focus(), []);

  const pick = (flight: FlightInfo | undefined) => {
    if (!flight) return;
    onClose();
    onPick(flight);
  };

  const onKeyDown = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      setIndex((i) => Math.min(i + 1, Math.max(results.length - 1, 0)));
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      setIndex((i) => Math.max(i - 1, 0));
    } else if (e.key === 'Enter') {
      e.preventDefault();
      pick(results[index]);
    } else if (e.key === 'Escape') {
      e.preventDefault();
      onClose();
    }
  };

  return (
    // biome-ignore lint/a11y/noStaticElementInteractions: clicking the dimmed backdrop closes the dialog; Esc does the same from the keyboard
    // biome-ignore lint/a11y/useKeyWithClickEvents: Esc in the input closes it
    <div className="switcher-backdrop" onClick={onClose}>
      <div
        className="switcher"
        role="dialog"
        aria-label="Go to flight"
        onClick={(e) => e.stopPropagation()}
        onKeyDown={(e) => e.stopPropagation()}
      >
        <input
          ref={input}
          value={query}
          placeholder="Go to flight..."
          aria-label="Flight name or folder"
          onChange={(e) => {
            setQuery(e.target.value);
            setIndex(0);
          }}
          onKeyDown={onKeyDown}
        />
        <ul>
          {results.map((f, i) => (
            <li key={f.id}>
              <button
                type="button"
                className={i === index ? 'selected' : ''}
                onMouseEnter={() => setIndex(i)}
                onClick={() => pick(f)}
              >
                <StatusDot status={f.status} />
                <span className="name">{flightTitle(f.cwd)}</span>
                <span className="path">{f.cwd}</span>
                <span className="status">{STATUS_LABEL[f.status]}</span>
              </button>
            </li>
          ))}
          {results.length === 0 && <li className="none">No flight matches.</li>}
        </ul>
      </div>
    </div>
  );
}
