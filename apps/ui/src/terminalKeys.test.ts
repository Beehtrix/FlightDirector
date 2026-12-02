import { describe, expect, it } from 'vitest';
import { clipboardAction, type KeyEventLike } from './terminalKeys';

const key = (over: Partial<KeyEventLike>): KeyEventLike => ({
  type: 'keydown',
  key: 'c',
  ctrlKey: true,
  shiftKey: false,
  altKey: false,
  metaKey: false,
  ...over,
});

describe('clipboardAction', () => {
  it('copies on Ctrl+C or Ctrl+Shift+C only while text is selected', () => {
    expect(clipboardAction(key({}), true)).toBe('copy');
    expect(clipboardAction(key({ shiftKey: true, key: 'C' }), true)).toBe('copy');
    expect(clipboardAction(key({}), false)).toBe('send');
  });

  it('pastes text on Ctrl+Shift+V', () => {
    expect(clipboardAction(key({ key: 'V', shiftKey: true }), false)).toBe('paste');
  });

  it('sends everything else to Claude, including Ctrl+V for image paste', () => {
    expect(clipboardAction(key({ type: 'keyup' }), true)).toBe('send');
    expect(clipboardAction(key({ ctrlKey: false }), true)).toBe('send');
    expect(clipboardAction(key({ altKey: true }), true)).toBe('send');
    expect(clipboardAction(key({ key: 'v' }), true)).toBe('send');
  });
});
