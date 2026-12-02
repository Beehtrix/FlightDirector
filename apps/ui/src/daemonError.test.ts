import { describe, expect, it } from 'vitest';
import { daemonErrorNotice, strayErrorReason, withDaemonError } from './daemonError';

/** The message as strayErrorNotice in packages/daemon/src/stray-errors.ts writes it. */
const stray = (why: string) =>
  `The daemon hit an unexpected error and carried on: ${why} (details in daemon.log)`;

describe('strayErrorReason', () => {
  it("gives the error's own text for a stray daemon error", () => {
    expect(strayErrorReason(stray('Cannot read properties of undefined'))).toBe(
      'Cannot read properties of undefined',
    );
  });

  it('is null for the answers to one bad request', () => {
    expect(strayErrorReason('invalid message')).toBeNull();
    expect(strayErrorReason('flight not found')).toBeNull();
    expect(strayErrorReason('')).toBeNull();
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

  it('still reads a message whose ending changed', () => {
    expect(strayErrorReason('The daemon hit an unexpected error and carried on: boom')).toBe(
      'boom',
    );
  });
});

describe('withDaemonError', () => {
  it('starts counting at the first stray error', () => {
    expect(withDaemonError(null, stray('boom'))).toEqual({ reason: 'boom', count: 1 });
  });

  it('counts each one and keeps the latest text', () => {
    const first = withDaemonError(null, stray('boom'));
    expect(withDaemonError(first, stray('bang'))).toEqual({ reason: 'bang', count: 2 });
  });

  it('leaves the board as it is for any other error message', () => {
    const current = { reason: 'boom', count: 1 };
    expect(withDaemonError(current, 'invalid message')).toBe(current);
    expect(withDaemonError(null, 'flight not found')).toBeNull();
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
