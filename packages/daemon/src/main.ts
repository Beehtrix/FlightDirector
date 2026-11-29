import type { AddressInfo } from 'node:net';
import type { DaemonReady } from '@fd/shared';
import { generateToken } from './auth.js';
import { FlightRegistry } from './flights.js';
import { spawnClaudePty } from './pty.js';
import { createDaemonServer } from './server.js';

const token = generateToken();
const registry = new FlightRegistry(spawnClaudePty);
const server = createDaemonServer(token, registry);

server.listen(0, '127.0.0.1', () => {
  const { port } = server.address() as AddressInfo;
  const ready: DaemonReady = { type: 'ready', port, token };
  process.stdout.write(`${JSON.stringify(ready)}\n`);
});

let stopping = false;
function shutdown(): void {
  if (stopping) return;
  stopping = true;
  registry.shutdown();
  server.close();
  process.exit(0);
}

// The parent holds our stdin open. When it closes (parent quit or crashed), stop all flights.
if (!process.stdin.isTTY) {
  process.stdin.on('end', shutdown);
  process.stdin.resume();
}
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
