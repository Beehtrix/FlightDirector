import { describe, expect, it } from 'vitest';
import { daemonErrorNotice, strayErrorReason, withDaemonError } from './daemonError';

/** The message as strayErrorNotice in packages/daemon/src/stray-errors.ts writes it. */
const stray = (why: string) =>
  `The daemon hit an unexpected error and carried on: ${why} (details in daemon.log)`;

describe('strayErrorReason', () => {
  it("gives the error's own text, without the daemon's wording around it", () => {
    expect(strayErrorReason(stray('Cannot read properties of undefined'))).toBe(
      'Cannot read properties of undefined',
    );
    // Reworded on the daemon's side, the text still shows whole (#325).
    expect(strayErrorReason('Something new went wrong')).toBe('Something new went wrong');
  });

  it('keeps an error text that itself has parentheses or colons', () => {
    expect(strayErrorReason(stray('EPERM: operation not permitted (C:\\My Work\\a.txt)'))).toBe(
      'EPERM: operation not permitted (C:\\My Work\\a.txt)',
    );
  });

  it('shortens a long text and names an empty one', () => {
    const reason = strayErrorReason(stray('x'.repeat(500)));
    expect(reason).toBe(`${'x'.repeat(200)}...`);
    expect(strayErrorReason(stray(''))).toBe('no message');
  });
});

describe('withDaemonError', () => {
  it('starts counting at the first stray error', () => {
    expect(withDaemonError(null, stray('boom'), true)).toEqual({ reason: 'boom', count: 1 });
  });

  it('counts each one and keeps the latest text', () => {
    const first = withDaemonError(null, stray('boom'), true);
    expect(withDaemonError(first, stray('bang'), true)).toEqual({ reason: 'bang', count: 2 });
  });

  it('leaves the board as it is for an answer to a bad request, whatever it says', () => {
    const current = { reason: 'boom', count: 1 };
    expect(withDaemonError(current, 'invalid message', false)).toBe(current);
    expect(withDaemonError(null, stray('looks stray, is not'), false)).toBeNull();
  });
});

describe('daemonErrorNotice', () => {
  it('says the daemon kept running and where the details are', () => {
    expect(daemonErrorNotice({ reason: 'boom', count: 1 })).toBe(
      'The daemon hit an error and kept running. Details are in daemon.log (Settings, Open logs folder).',
    );
  });

  it('says how many when there were several', () => {
    expect(daemonErrorNotice({ reason: 'boom', count: 3 })).toMatch(
      /^The daemon hit 3 errors and kept running\./,
    );
  });
});
