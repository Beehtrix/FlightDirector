import type { FlightInfo } from '@fd/shared';
import { type KeyboardEvent, useEffect, useMemo, useRef, useState } from 'react';
import { type Command, commandQuery, rankCommands } from './commands';
import { useDialogFocus } from './dialogFocus';
import { rankFlights } from './fuzzy';
import { flightLabel, pathTail } from './layout';
import { STATUS_LABEL, StatusDot } from './StatusDot';
import { useBoard } from './store';

/**
 * Find a flight by typing part of its folder name or path; Enter jumps to it. Typed after ">",
 * it runs a command instead (#251): an app action, with its hotkey, or a flight's own action.
 */
export function Switcher({
  onPick,
  onClose,
  commands,
}: {
  onPick: (flight: FlightInfo) => void;
  onClose: () => void;
  commands: readonly Command[];
}) {
  const flights = useBoard((s) => s.flights);
  const [query, setQuery] = useState('');
  const [index, setIndex] = useState(0);
  const input = useRef<HTMLInputElement>(null);
  const inCommands = commandQuery(query);
  const results = useMemo(() => rankFlights(flights, query), [flights, query]);
  const found = useMemo(
    () => (inCommands === null ? [] : rankCommands(commands, inCommands)),
    [commands, inCommands],
  );
  const count = inCommands === null ? results.length : found.length;

  // Focus comes back to where it was (usually a flight's terminal) when the switcher closes
  // without moving to another flight. Then the input takes it, ready to type.
  const dialog = useDialogFocus<HTMLDivElement>();
  useEffect(() => input.current?.focus(), []);

  // Arrowing through a long list keeps the picked flight in view.
  const selected = useRef<HTMLButtonElement>(null);
  // biome-ignore lint/correctness/useExhaustiveDependencies: index only says when to look
  useEffect(() => {
    selected.current?.scrollIntoView({ block: 'nearest' });
  }, [index]);

  const pick = (flight: FlightInfo | undefined) => {
    if (!flight) return;
    onClose();
    onPick(flight);
  };

  // After the switcher has closed and handed focus back, so a command that moves focus (a row's
  // question, a dialog) keeps it.
  const runCommand = (command: Command | undefined) => {
    if (!command) return;
    onClose();
    requestAnimationFrame(() => command.run());
  };

  const onKeyDown = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      setIndex((i) => Math.min(i + 1, Math.max(count - 1, 0)));
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      setIndex((i) => Math.max(i - 1, 0));
    } else if (e.key === 'Enter') {
      e.preventDefault();
      if (inCommands === null) pick(results[index]);
      else runCommand(found[index]);
    }
  };

  return (
    // biome-ignore lint/a11y/noStaticElementInteractions: clicking the dimmed backdrop closes the dialog; Esc does the same from the keyboard
    // biome-ignore lint/a11y/useKeyWithClickEvents: Esc anywhere in the dialog closes it
    <div className="switcher-backdrop" onClick={onClose}>
      <div
        ref={dialog}
        tabIndex={-1}
        className="switcher"
        role="dialog"
        aria-modal="true"
        aria-label="Go to flight"
        onClick={(e) => e.stopPropagation()}
        onKeyDown={(e) => {
          e.stopPropagation();
          // On the dialog, not the input: a click on a row or the box moves focus off the input.
          if (e.key === 'Escape') {
            e.preventDefault();
            onClose();
          }
        }}
      >
        <input
          ref={input}
          value={query}
          placeholder="Go to flight, or type > for a command"
          aria-label={inCommands === null ? 'Flight name or folder' : 'Command'}
          onChange={(e) => {
            setQuery(e.target.value);
            setIndex(0);
          }}
          onKeyDown={onKeyDown}
        />
        {inCommands !== null && (
          <ul>
            {found.map((c, i) => (
              <li key={c.id}>
                <button
                  ref={i === index ? selected : undefined}
                  type="button"
                  className={`command ${i === index ? 'selected' : ''}`}
                  onMouseEnter={() => setIndex(i)}
                  onClick={() => runCommand(c)}
                >
                  <span className="name">{c.label}</span>
                  {c.hotkey && <kbd className="status">{c.hotkey}</kbd>}
                </button>
              </li>
            ))}
            {found.length === 0 && <li className="none">No command matches.</li>}
          </ul>
        )}
        {inCommands === null && (
          <ul>
            {results.map((f, i) => (
              <li key={f.id}>
                <button
                  ref={i === index ? selected : undefined}
                  type="button"
                  className={i === index ? 'selected' : ''}
                  onMouseEnter={() => setIndex(i)}
                  onClick={() => pick(f)}
                >
                  <StatusDot status={f.status} />
                  <span className="name">{flightLabel(f)}</span>
                  {/* The end of the path, so the repo and worktree folders always show (#250). */}
                  <span className="path" title={f.cwd}>
                    {f.worktree ? `${f.worktree.branch} · ${pathTail(f.cwd)}` : pathTail(f.cwd)}
                  </span>
                  <span className="status">{STATUS_LABEL[f.status]}</span>
                </button>
              </li>
            ))}
            {results.length === 0 && <li className="none">No flight matches.</li>}
          </ul>
        )}
      </div>
    </div>
  );
}
