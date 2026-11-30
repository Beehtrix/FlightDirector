import { describe, expect, it } from 'vitest';
import {
  allowedExternalUrl,
  devUiUrl,
  fromWindow,
  isPopoutId,
  mayGetConnection,
} from './checks.js';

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

describe('IPC sender checks', () => {
  const mainFrame = { name: 'main' };
  const board = { mainFrame };
  const popout = { mainFrame: { name: 'popout' } };
  const fromBoard = { sender: board, senderFrame: mainFrame };
  const fromSubframe = { sender: board, senderFrame: { name: 'iframe' } };
  const fromPopout = { sender: popout, senderFrame: popout.mainFrame };

  it('takes board-only messages from the board main frame alone', () => {
    expect(fromWindow(fromBoard, board)).toBe(true);
    expect(fromWindow(fromPopout, board)).toBe(false);
    expect(fromWindow(fromSubframe, board)).toBe(false);
    expect(fromWindow({ sender: board, senderFrame: null }, board)).toBe(false);
  });

  it('gives the connection only to the main frame of an app window', () => {
    expect(mayGetConnection(fromBoard, true)).toBe(true);
    expect(mayGetConnection(fromPopout, true)).toBe(true);
    expect(mayGetConnection(fromSubframe, true)).toBe(false);
    expect(mayGetConnection(fromBoard, false)).toBe(false);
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
