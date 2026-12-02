import { describe, expect, it } from 'vitest';
import {
  allowedExternalUrl,
  CRASH_WINDOW_MS,
  devProfileFolder,
  devUiUrl,
  fromWindow,
  isPopoutId,
  MAX_CRASH_RELOADS,
  MAX_POPOUTS,
  mayGetConnection,
  mayOpenPopout,
  shouldReloadAfterCrash,
  stopQuestion,
  unsavedCount,
} from './checks.js';

describe('devProfileFolder', () => {
  it('names a separate data folder for a dev build only, from a short plain name', () => {
    expect(devProfileFolder('dev', false)).toBe('FlightDirector-dev');
    expect(devProfileFolder('dev', true)).toBeNull();
    expect(devProfileFolder(undefined, false)).toBeNull();
    for (const bad of ['', '..\\x', 'a/b', 'x'.repeat(40)]) {
      expect(devProfileFolder(bad, false)).toBeNull();
    }
  });
});

describe('mayOpenPopout', () => {
  it('allows pop-outs up to the cap and no further', () => {
    expect(mayOpenPopout(0)).toBe(true);
    expect(mayOpenPopout(MAX_POPOUTS - 1)).toBe(true);
    expect(mayOpenPopout(MAX_POPOUTS)).toBe(false);
  });
});

describe('shouldReloadAfterCrash', () => {
  it('reloads after a crash, but not after a clean exit', () => {
    expect(shouldReloadAfterCrash('crashed', [], 1000)).toBe(true);
    expect(shouldReloadAfterCrash('oom', [], 1000)).toBe(true);
    expect(shouldReloadAfterCrash('clean-exit', [], 1000)).toBe(false);
  });

  it('stops reloading a board that keeps crashing, until the crashes are old', () => {
    const now = 10 * CRASH_WINDOW_MS;
    const recent = Array.from({ length: MAX_CRASH_RELOADS }, (_, i) => now - 1000 * (i + 1));
    expect(shouldReloadAfterCrash('crashed', recent.slice(1), now)).toBe(true);
    expect(shouldReloadAfterCrash('crashed', recent, now)).toBe(false);
    expect(shouldReloadAfterCrash('crashed', recent, now + CRASH_WINDOW_MS)).toBe(true);
  });
});

describe('stopQuestion and unsavedCount', () => {
  it('asks when flights are working or files are unsaved, and only then', () => {
    expect(stopQuestion(0, 0)).toBeNull();
    expect(stopQuestion(1, 0)).toBe('1 flight is still working.');
    expect(stopQuestion(0, 2)).toBe('2 files have unsaved changes.');
    expect(stopQuestion(3, 1)).toBe('3 flights are still working, and 1 file has unsaved changes.');
  });

  it('accepts only a small whole count from the page', () => {
    expect(unsavedCount(2)).toBe(2);
    for (const raw of [-1, 1.5, '2', null, 1e6]) expect(unsavedCount(raw)).toBeNull();
  });
});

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
