import { GLOBAL_ACTIONS, HotkeyAction } from '@fd/shared';
import { describe, expect, it } from 'vitest';
import { hotkeyStandsDown } from './hotkeyScope';

describe('hotkeyStandsDown', () => {
  it('lets every hotkey run while no dialog is open', () => {
    for (const action of HotkeyAction.options) expect(hotkeyStandsDown(action, false)).toBe(false);
  });

  it('holds back the hotkeys that change the board behind an open dialog', () => {
    for (const action of [
      'preset1',
      'preset8',
      'listView',
      'gitPanel',
      'filesPanel',
      'sidebar',
    ] as const) {
      expect(hotkeyStandsDown(action, true)).toBe(true);
    }
  });

  it('holds back the hotkeys that would open another dialog over this one', () => {
    expect(hotkeyStandsDown('launch', true)).toBe(true);
    expect(hotkeyStandsDown('switcher', true)).toBe(true);
  });

  it('still opens the guide and quits from a dialog', () => {
    expect(hotkeyStandsDown('help', true)).toBe(false);
    expect(hotkeyStandsDown('quit', true)).toBe(false);
  });

  it('only lets through in-app actions, which this listener handles', () => {
    const through = HotkeyAction.options.filter((a) => !hotkeyStandsDown(a, true));
    expect(through.some((a) => GLOBAL_ACTIONS.includes(a))).toBe(false);
  });
});
