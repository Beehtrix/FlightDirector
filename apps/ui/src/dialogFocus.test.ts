import { describe, expect, it } from 'vitest';
import { type Focusable, focusDialog, wrapTab } from './dialogFocus';

function element(log: string[], name: string, isConnected = true): Focusable {
  return { isConnected, focus: () => log.push(name) };
}

describe('focusDialog', () => {
  it('focuses the dialog, then gives focus back to the opener', () => {
    const log: string[] = [];
    const restore = focusDialog(element(log, 'dialog'), element(log, 'opener'));
    expect(log).toEqual(['dialog']);
    restore();
    expect(log).toEqual(['dialog', 'opener']);
  });

  it('leaves focus alone if the opener is gone or there was none', () => {
    const log: string[] = [];
    focusDialog(element(log, 'dialog'), element(log, 'opener', false))();
    focusDialog(null, null)();
    expect(log).toEqual(['dialog']);
  });
});

describe('wrapTab', () => {
  const stops = ['close', 'name', 'launch'];

  it('goes around at the ends, so Tab never leaves the dialog', () => {
    expect(wrapTab(stops, 'launch', false)).toBe('close');
    expect(wrapTab(stops, 'close', true)).toBe('launch');
  });

  it('leaves moves between stops to the browser', () => {
    expect(wrapTab(stops, 'close', false)).toBeNull();
    expect(wrapTab(stops, 'name', false)).toBeNull();
    expect(wrapTab(stops, 'name', true)).toBeNull();
    expect(wrapTab(stops, 'launch', true)).toBeNull();
  });

  it('comes in from the dialog box itself, or from outside, at the near end', () => {
    expect(wrapTab(stops, null, false)).toBe('close');
    expect(wrapTab(stops, null, true)).toBe('launch');
    expect(wrapTab(stops, 'terminal', true)).toBe('launch');
  });

  it('has nowhere to go in a dialog with no stops', () => {
    expect(wrapTab([], null, false)).toBeNull();
  });
});
