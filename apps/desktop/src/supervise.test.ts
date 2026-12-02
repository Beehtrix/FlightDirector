import { describe, expect, it, vi } from 'vitest';
import { onDaemonClosed, type SupervisorSteps } from './supervise.js';

function steps(over: Partial<SupervisorSteps<string>> = {}) {
  const calls: string[] = [];
  const all: SupervisorSteps<string> = {
    quitting: () => false,
    askRestart: async () => {
      calls.push('ask');
      return true;
    },
    start: async () => {
      calls.push('start');
      return 'daemon 2';
    },
    use: (d) => calls.push(`use ${d}`),
    rearm: (d) => calls.push(`rearm ${d}`),
    reload: () => calls.push('reload'),
    failed: vi.fn(() => calls.push('failed')),
    quit: () => calls.push('quit'),
    ...over,
  };
  return { all, calls };
}

describe('onDaemonClosed', () => {
  it('does nothing while the app is quitting (the exit is expected)', async () => {
    const { all, calls } = steps({ quitting: () => true });
    await onDaemonClosed(all);
    expect(calls).toEqual([]);
  });

  it('on Restart starts a daemon, points the app at it, watches it, then reloads', async () => {
    const { all, calls } = steps();
    await onDaemonClosed(all);
    expect(calls).toEqual(['ask', 'start', 'use daemon 2', 'rearm daemon 2', 'reload']);
  });

  it('quits when the user chooses Quit', async () => {
    const { all, calls } = steps({ askRestart: async () => false });
    await onDaemonClosed(all);
    expect(calls).toEqual(['quit']);
  });

  it('says so and quits when the restart fails', async () => {
    const { all, calls } = steps({
      start: async () => {
        throw new Error('no port');
      },
    });
    await onDaemonClosed(all);
    expect(calls).toEqual(['ask', 'failed', 'quit']);
    expect(all.failed).toHaveBeenCalledWith(new Error('no port'));
  });
});
