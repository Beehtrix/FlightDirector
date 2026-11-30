import { describe, expect, it } from 'vitest';
import { allowedExternalUrl, devUiUrl, isPopoutId } from './checks.js';

describe('allowedExternalUrl', () => {
  it('allows https GitHub links', () => {
    expect(allowedExternalUrl('https://github.com/a/b')).toBe('https://github.com/a/b');
  });

  it('refuses everything else', () => {
    for (const raw of [
      'http://github.com/a',
      'https://github.com.evil.example/',
      'https://evil.example/?github.com',
      'https://gist.github.com/x',
      'file:///C:/Windows/System32/calc.exe',
      'javascript:alert(1)',
      'not a url',
      '',
      42,
      null,
      undefined,
      { href: 'https://github.com/a' },
    ]) {
      expect(allowedExternalUrl(raw)).toBeNull();
    }
  });
});

describe('isPopoutId', () => {
  it('accepts a UUID', () => {
    expect(isPopoutId('0b4f2a8e-1c3d-4e5f-8a9b-0c1d2e3f4a5b')).toBe(true);
  });

  it('refuses paths, empty, too long, and non-strings', () => {
    for (const raw of ['../x', '', 'a'.repeat(65), 'a/b', 'a b', 7, null, undefined]) {
      expect(isPopoutId(raw)).toBe(false);
    }
  });
});

describe('devUiUrl', () => {
  it('is ignored by the installed app', () => {
    expect(devUiUrl('http://127.0.0.1:5173/', true)).toBeNull();
  });

  it('allows only an http dev server on this machine', () => {
    expect(devUiUrl('http://localhost:5173/', false)).toBe('http://localhost:5173/');
    expect(devUiUrl('http://127.0.0.1:5173', false)).toBe('http://127.0.0.1:5173/');
    for (const raw of [undefined, '', 'https://localhost:5173/', 'http://evil.example/', 'nope']) {
      expect(devUiUrl(raw, false)).toBeNull();
    }
  });
});
