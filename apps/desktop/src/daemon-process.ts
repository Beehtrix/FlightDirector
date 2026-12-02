import { type ChildProcessByStdio, spawn } from 'node:child_process';
import { createInterface } from 'node:readline';
import type { Readable, Writable } from 'node:stream';
import { fileURLToPath } from 'node:url';
import { type DaemonConnection, DaemonReady, FlightList } from '@fd/shared';
import { app } from 'electron';
import type { DaemonLog } from './daemon-log.js';

export interface DaemonProcess {
  child: ChildProcessByStdio<Writable, Readable, Readable>;
  ready: DaemonReady;
}

/**
 * Start the daemon with Electron's own Node runtime, so node-pty loads against the same binary
 * in development and in a packaged app. Resolves with the ready line it prints on stdout. Its
 * stderr goes to `log`, and in development to this process's stderr as well.
 */
export function startDaemon(log: DaemonLog): Promise<DaemonProcess> {
  const entry = fileURLToPath(import.meta.resolve('@fd/daemon/main'));
  const child = spawn(process.execPath, [entry], {
    env: { ...process.env, ELECTRON_RUN_AS_NODE: '1', FD_DATA_DIR: app.getPath('userData') },
    stdio: ['pipe', 'pipe', 'pipe'],
    windowsHide: true,
  });
  log.start();
  child.stderr.on('data', (chunk: Buffer) => {
    log.write(chunk);
    if (!app.isPackaged) process.stderr.write(chunk);
  });
  return new Promise((resolve, reject) => {
    const lines = createInterface({ input: child.stdout });
    lines.once('line', (line) => {
      try {
        resolve({ child, ready: DaemonReady.parse(JSON.parse(line)) });
      } catch (err) {
        reject(new Error(`daemon sent an invalid ready line: ${line}`, { cause: err }));
      }
    });
    child.once('exit', (code) => reject(new Error(`daemon exited before ready (code ${code})`)));
    // A process that cannot be started emits 'error' and no 'exit'. Without a listener that
    // would be an uncaught exception in Electron main.
    child.on('error', (err) => {
      log.write(`daemon process error: ${String(err)}\n`);
      reject(new Error(`daemon could not be started: ${String(err)}`, { cause: err }));
    });
  });
}

/**
 * The daemon's flight list, or null if it cannot be read (then Quit does not ask). A daemon that
 * accepts the request and never answers counts as unreadable after `timeoutMs`, so Quit and
 * Update always get an answer and can still stop it.
 */
export async function daemonFlights(
  conn: DaemonConnection,
  timeoutMs = 3000,
): Promise<FlightList | null> {
  try {
    const res = await fetch(`http://127.0.0.1:${conn.port}/flights`, {
      headers: { Authorization: `Bearer ${conn.token}` },
      signal: AbortSignal.timeout(timeoutMs),
    });
    return FlightList.parse(await res.json());
  } catch {
    return null;
  }
}
