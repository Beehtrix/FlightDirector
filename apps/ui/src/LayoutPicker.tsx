import type { LayoutsState } from '@fd/shared';
import type { DockviewApi } from 'dockview-react';
import { type FormEvent, useState } from 'react';
import { applyPreset } from './dock';
import { initialPreset } from './layout';
import { loadLayout, saveLayout } from './restore';
import { onBoardOnly } from './reveal';
import { useBoard } from './store';

/** Switch to, save, and delete named layouts. */
export function LayoutPicker({
  api,
  saveLayouts,
}: {
  api: DockviewApi | null;
  saveLayouts: (state: LayoutsState) => void;
}) {
  const layouts = useBoard((s) => s.layouts);
  const [selected, setSelected] = useState('');
  const [name, setName] = useState('');

  const choose = (value: string) => {
    setSelected(value);
    const saved = layouts.saved.find((l) => l.name === value);
    if (!api || !saved) return;
    const flights = onBoardOnly(useBoard.getState().flights);
    if (!loadLayout(api, saved.layout, flights)) {
      applyPreset(api, initialPreset(flights.filter((f) => f.exit === null).length), flights);
    }
  };

  const save = (e: FormEvent) => {
    e.preventDefault();
    const trimmed = name.trim();
    if (!api || !trimmed) return;
    const entry = { name: trimmed, layout: saveLayout(api) };
    const others = layouts.saved.filter((l) => l.name !== trimmed);
    saveLayouts({ ...layouts, saved: [...others, entry] });
    setSelected(trimmed);
    setName('');
  };

  const remove = () => {
    saveLayouts({ ...layouts, saved: layouts.saved.filter((l) => l.name !== selected) });
    setSelected('');
  };

  return (
    <div className="layouts">
      <div className="layouts-row">
        <select
          aria-label="Saved layouts"
          value={selected}
          onChange={(e) => choose(e.target.value)}
        >
          <option value="">Saved layouts</option>
          {layouts.saved.map((l) => (
            <option key={l.name} value={l.name}>
              {l.name}
            </option>
          ))}
        </select>
        <button type="button" disabled={!selected} onClick={remove} title="Delete this layout">
          Delete
        </button>
      </div>
      <form className="layouts-row" onSubmit={save}>
        <input
          aria-label="Layout name"
          placeholder="Layout name"
          maxLength={64}
          value={name}
          onChange={(e) => setName(e.target.value)}
        />
        <button type="submit" disabled={!name.trim()} title="Save the current board">
          Save
        </button>
      </form>
    </div>
  );
}
