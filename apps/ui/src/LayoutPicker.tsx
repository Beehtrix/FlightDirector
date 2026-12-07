import type { LayoutsState } from '@fd/shared';
import type { DockviewApi } from 'dockview-react';
import { type FormEvent, useState } from 'react';
import { applyPreset } from './dock';
import { initialPreset } from './layout';
import { loadLayout, saveLayout } from './restore';
import { onBoardOnly } from './reveal';
import { confirmUnsaved, useBoard } from './store';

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
  const [naming, setNaming] = useState(false);

  const choose = (value: string) => {
    const saved = layouts.saved.find((l) => l.name === value);
    if (saved && api && !confirmUnsaved('Change the layout')) return;
    setSelected(value);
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
    // Names that differ only in case are one layout, so saving "Review" replaces "review".
    const others = layouts.saved.filter((l) => l.name.toLowerCase() !== trimmed.toLowerCase());
    saveLayouts({ ...layouts, saved: [...others, entry] });
    setSelected(trimmed);
    setName('');
    setNaming(false);
  };

  const remove = () => {
    if (!window.confirm(`Delete the saved layout "${selected}"?`)) return;
    saveLayouts({ ...layouts, saved: layouts.saved.filter((l) => l.name !== selected) });
    setSelected('');
  };

  return (
    <div className="layouts">
      <div className="layouts-row">
        <select
          aria-label="Saved layouts"
          title="Arrange the tiles as a layout you saved"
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
        {selected ? (
          <button type="button" onClick={remove} title="Delete this saved layout">
            Delete
          </button>
        ) : (
          <button
            type="button"
            onClick={() => setNaming((v) => !v)}
            aria-expanded={naming}
            title="Save the current board as a named layout"
          >
            Save current
          </button>
        )}
      </div>
      {naming && (
        <form className="layouts-row" onSubmit={save}>
          <input
            aria-label="Layout name"
            placeholder="Name this layout"
            maxLength={64}
            value={name}
            // biome-ignore lint/a11y/noAutofocus: the field opens on request, ready to type
            autoFocus
            onChange={(e) => setName(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Escape') setNaming(false);
            }}
          />
          <button type="submit" disabled={!name.trim()}>
            Save
          </button>
        </form>
      )}
    </div>
  );
}
