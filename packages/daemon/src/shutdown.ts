import type { Server } from 'node:http';
import type { FlightRegistry } from './flights.js';
import type { ResumeLog } from './resume.js';

/** How long Quit waits for pending JSON writes before the daemon exits anyway. */
export const SHUTDOWN_WRITE_WAIT_MS = 1000;

/**
 * Quit: stop every flight and the server, then wait for the stores' pending writes (up to
 * `waitMs`), so the last change before Quit is not cut off. Flights stopped by Quit must stay
 * resumable, so flights.json stops recording before the PTYs are killed (their exits would
 * otherwise be saved).
 */
export async function shutdownDaemon(
  resume: Pick<ResumeLog, 'freeze' | 'settled'>,
  registry: Pick<FlightRegistry, 'shutdown'>,
  server: Pick<Server, 'close'>,
  stores: readonly { settled(): Promise<void> }[] = [],
  waitMs = SHUTDOWN_WRITE_WAIT_MS,
): Promise<void> {
  resume.freeze();
  registry.shutdown();
  server.close();
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<void>((resolve) => {
    timer = setTimeout(resolve, waitMs);
  });
  const writes = Promise.all([resume, ...stores].map((s) => s.settled().catch(() => {})));
  await Promise.race([writes, timeout]);
  clearTimeout(timer);
}

/** The parts of the process the daemon's stop is wired to. */
export interface StopSignals {
  stdin: { isTTY?: boolean; on(event: 'end', listener: () => void): unknown; resume(): unknown };
  on(event: 'SIGINT' | 'SIGTERM', listener: () => void): unknown;
}

/**
 * Stop once, whatever asks first: the parent closing our stdin (it quit or crashed; it holds
 * stdin open while it runs), or SIGINT or SIGTERM. `stop` runs once, then `exit`, even when it
 * fails. Returns the stop, for anything else that ends the daemon.
 */
export function wireStop(
  proc: StopSignals,
  stop: () => Promise<void>,
  exit: () => void,
): () => void {
  let stopping = false;
  const once = () => {
    if (stopping) return;
    stopping = true;
    void stop()
      .catch(() => {})
      .finally(exit);
  };
  if (!proc.stdin.isTTY) {
    proc.stdin.on('end', once);
    proc.stdin.resume();
  }
  proc.on('SIGINT', once);
  proc.on('SIGTERM', once);
  return once;
}
