import { describe, expect, it } from 'vitest';
import { clipboardAction, GITHUB_LINK, type KeyEventLike } from './terminalKeys';

describe('GITHUB_LINK', () => {
  const find = (text: string) => text.match(GITHUB_LINK)?.[0] ?? null;

  it('finds a GitHub link without the punctuation after it', () => {
    expect(find('PR: https://github.com/acme/api/pull/42.')).toBe(
      'https://github.com/acme/api/pull/42',
    );
    expect(find('(see https://github.com/acme/api/issues/7)')).toBe(
      'https://github.com/acme/api/issues/7',
    );
  });

  it('ignores other sites and plain http', () => {
    expect(find('https://example.com/x')).toBeNull();
    expect(find('http://github.com/acme/api')).toBeNull();
    expect(find('https://github.com.evil.io/x')).toBeNull();
  });
});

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
