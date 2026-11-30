import type { Server } from 'node:http';
import type { FlightRegistry } from './flights.js';
import type { ResumeLog } from './resume.js';

/**
 * Quit: stop every flight and the server. Flights stopped by Quit must stay resumable, so
 * flights.json stops recording before the PTYs are killed (their exits would otherwise be saved).
 */
export function shutdownDaemon(
  resume: Pick<ResumeLog, 'freeze'>,
  registry: Pick<FlightRegistry, 'shutdown'>,
  server: Pick<Server, 'close'>,
): void {
  resume.freeze();
  registry.shutdown();
  server.close();
}
