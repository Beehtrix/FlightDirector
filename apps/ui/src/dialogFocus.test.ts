import { describe, expect, it } from 'vitest';
import { type Focusable, focusDialog } from './dialogFocus';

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
