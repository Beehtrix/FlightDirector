import { errorText } from '@fd/shared';

/** The part of `process` the guard listens on, so a test can pass an EventEmitter. */
export interface StrayErrorSource {
  on(event: 'uncaughtException' | 'unhandledRejection', listener: (err: unknown) => void): unknown;
}

/** What the board is told after a stray error, as an `error` message. */
export function strayErrorNotice(err: unknown): string {
  const why = errorText(err);
  return `The daemon hit an unexpected error and carried on: ${why} (details in daemon.log)`;
}

/**
 * A stray rejection or a throw in an event callback must never take every flight down with the
 * daemon (only Quit stops them): both are logged and told to the board, and the daemon carries on.
 * Nothing here may throw, since a throw inside the uncaughtException listener ends the process.
 */
export function surviveStrayErrors(
  source: StrayErrorSource,
  tell: (message: string) => void,
  log: (...args: unknown[]) => void = console.error,
): void {
  const handle = (what: string) => (err: unknown) => {
    try {
      log(`daemon: ${what}:`, err);
      tell(strayErrorNotice(err));
    } catch {
      // Logging or telling failed; the flights matter more than the report.
    }
  };
  source.on('uncaughtException', handle('uncaught exception'));
  source.on('unhandledRejection', handle('unhandled rejection'));
}
