import { describe, expect, it } from 'vitest';
import { applyBindings, type Shortcuts } from './hotkey-bindings.js';

type Action = 'nextFlight' | 'showHide';

/** The OS as Electron shows it: a binding is held by one owner, and a held one cannot be taken. */
function os(takenByOthers: string[] = []) {
  const held = new Map<string, () => void>();
  const shortcuts: Shortcuts = {
    register: (binding, run) => {
      if (held.has(binding) || takenByOthers.includes(binding)) return false;
      held.set(binding, run);
      return true;
    },
    unregister: (binding) => void held.delete(binding),
  };
  return { held, shortcuts };
}

const pressed: Action[] = [];
const run: Record<Action, () => void> = {
  nextFlight: () => pressed.push('nextFlight'),
  showHide: () => pressed.push('showHide'),
};
const any = () => true;

describe('applyBindings', () => {
  it('swaps two bindings, which needs both released before either is taken', () => {
    const { held, shortcuts } = os();
    const current: Partial<Record<Action, string>> = {};
    const first = { nextFlight: 'Ctrl+Alt+F12', showHide: 'Ctrl+Alt+Space' };
    expect(applyBindings(shortcuts, current, first, run, any)).toEqual([]);

    const swapped = { nextFlight: 'Ctrl+Alt+Space', showHide: 'Ctrl+Alt+F12' };
    expect(applyBindings(shortcuts, current, swapped, run, any)).toEqual([]);
    expect(current).toEqual(swapped);
    pressed.length = 0;
    held.get('Ctrl+Alt+Space')?.();
    held.get('Ctrl+Alt+F12')?.();
    expect(pressed).toEqual(['nextFlight', 'showHide']);
  });

  it('reports a binding another app holds, and takes it once it is free', () => {
    const taken = ['Ctrl+Alt+F12'];
    const { held, shortcuts } = os(taken);
    const current: Partial<Record<Action, string>> = {};
    const bindings = { nextFlight: 'Ctrl+Alt+F12', showHide: 'Ctrl+Alt+Space' };
    expect(applyBindings(shortcuts, current, bindings, run, any)).toEqual(['nextFlight']);
    expect(current).toEqual({ showHide: 'Ctrl+Alt+Space' });
    taken.length = 0;
    expect(applyBindings(shortcuts, current, bindings, run, any)).toEqual([]);
    expect([...held.keys()].sort()).toEqual(['Ctrl+Alt+F12', 'Ctrl+Alt+Space']);
  });

  it('releases the old binding and registers nothing for one that may not be used', () => {
    const { held, shortcuts } = os();
    const current: Partial<Record<Action, string>> = {};
    applyBindings(
      shortcuts,
      current,
      { nextFlight: 'Ctrl+Alt+F12', showHide: 'Ctrl+Alt+Space' },
      run,
      any,
    );
    const failed = applyBindings(
      shortcuts,
      current,
      { nextFlight: 'Ctrl+K', showHide: 'Ctrl+Alt+Space' },
      run,
      (b) => b !== 'Ctrl+K',
    );
    expect(failed).toEqual([]);
    expect([...held.keys()]).toEqual(['Ctrl+Alt+Space']);
  });
});
