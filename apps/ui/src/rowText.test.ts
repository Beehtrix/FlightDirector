import { describe, expect, it } from 'vitest';
import { rowDetail, rowStatus } from './rowText';

const MIN = 60_000;

describe('rowStatus', () => {
  const now = 100 * MIN;

  it('gives the status and the time in it', () => {
    expect(
      rowStatus({ status: 'working', statusSince: now - 4 * MIN, exit: null, stopped: false }, now),
    ).toBe('working 4m');
    expect(
      rowStatus(
        { status: 'needs-you', statusSince: now - 12 * MIN, exit: null, stopped: false },
        now,
      ),
    ).toBe('needs you 12m');
    expect(
      rowStatus({ status: 'starting', statusSince: now, exit: null, stopped: false }, now),
    ).toBe('starting <1m');
  });

  it('says how an ended flight ended, and how long ago', () => {
    expect(
      rowStatus(
        { status: 'exited', statusSince: now - 90 * MIN, exit: { exitCode: 0 }, stopped: true },
        now,
      ),
    ).toBe('stopped 1h 30m');
    expect(
      rowStatus(
        { status: 'error', statusSince: now - 5 * MIN, exit: { exitCode: 1 }, stopped: false },
        now,
      ),
    ).toBe('error 5m (code 1)');
  });
});

describe('rowDetail', () => {
  it('gives what a flight that needs you is asking', () => {
    expect(
      rowDetail({ status: 'needs-you', exit: null, notice: 'Claude needs your permission' }),
    ).toBe('Claude needs your permission');
    expect(rowDetail({ status: 'needs-you', exit: null, notice: null })).toBeNull();
  });

  it('gives the start of the last message of a finished run, on one line', () => {
    expect(
      rowDetail({
        status: 'done',
        exit: null,
        notice: null,
        summary: 'Fixed the tests.\n\n  Two were flaky.',
      }),
    ).toBe('Fixed the tests. Two were flaky.');
    expect(
      rowDetail({ status: 'idle', exit: null, notice: null, summary: 'x'.repeat(500) }),
    ).toHaveLength(140);
  });

  it('says nothing while a flight works, or once it has ended', () => {
    expect(rowDetail({ status: 'working', exit: null, notice: 'old', summary: 'old' })).toBeNull();
    expect(
      rowDetail({ status: 'exited', exit: { exitCode: 0 }, notice: null, summary: 'Done.' }),
    ).toBeNull();
    expect(rowDetail({ status: 'done', exit: null, notice: null, summary: '  ' })).toBeNull();
  });
});
