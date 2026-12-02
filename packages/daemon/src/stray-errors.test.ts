import { EventEmitter } from 'node:events';
import { describe, expect, it, vi } from 'vitest';
import { strayErrorNotice, surviveStrayErrors } from './stray-errors.js';

describe('surviveStrayErrors', () => {
  it('logs an uncaught exception and tells the board, without throwing', () => {
    const source = new EventEmitter();
    const tell = vi.fn();
    const log = vi.fn();
    surviveStrayErrors(source, tell, log);
    const err = new Error('boom');
    expect(() => source.emit('uncaughtException', err)).not.toThrow();
    expect(log).toHaveBeenCalledWith('daemon: uncaught exception:', err);
    expect(tell).toHaveBeenCalledWith(strayErrorNotice(err));
    expect(strayErrorNotice(err)).toContain('boom');
  });

  it('handles an unhandled rejection the same way, whatever was thrown', () => {
    const source = new EventEmitter();
    const tell = vi.fn();
    const log = vi.fn();
    surviveStrayErrors(source, tell, log);
    source.emit('unhandledRejection', 'just a string');
    expect(log).toHaveBeenCalledWith('daemon: unhandled rejection:', 'just a string');
    expect(tell).toHaveBeenCalledWith(strayErrorNotice('just a string'));
  });

  it('never throws from the listener, even when telling or logging fails', () => {
    const source = new EventEmitter();
    const tell = vi.fn(() => {
      throw new Error('no board');
    });
    surviveStrayErrors(source, tell, vi.fn());
    expect(() => source.emit('uncaughtException', new Error('boom'))).not.toThrow();
    const quiet = new EventEmitter();
    surviveStrayErrors(quiet, vi.fn(), () => {
      throw new Error('no log');
    });
    expect(() => quiet.emit('unhandledRejection', new Error('boom'))).not.toThrow();
  });
});
