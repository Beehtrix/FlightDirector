import { type ChildProcessByStdio, spawn } from 'node:child_process';
import { createInterface } from 'node:readline';
import type { Readable, Writable } from 'node:stream';
import { fileURLToPath } from 'node:url';
import { type DaemonConnection, DaemonReady, FlightList } from '@fd/shared';
import { app } from 'electron';

export interface DaemonProcess {
  child: ChildProcessByStdio<Writable, Readable, null>;
  ready: DaemonReady;
}

/**
 * Start the daemon with Electron's own Node runtime, so node-pty loads against the same binary
 * in development and in a packaged app. Resolves with the ready line it prints on stdout.
 */
export function startDaemon(): Promise<DaemonProcess> {
  const entry = fileURLToPath(import.meta.resolve('@fd/daemon/main'));
  const child = spawn(process.execPath, [entry], {
    env: { ...process.env, ELECTRON_RUN_AS_NODE: '1', FD_DATA_DIR: app.getPath('userData') },
    stdio: ['pipe', 'pipe', 'inherit'],
    windowsHide: true,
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
  });
}

/** The daemon's flight list, or null if it cannot be read (then Quit does not ask). */
export async function daemonFlights(conn: DaemonConnection): Promise<FlightList | null> {
  try {
    const res = await fetch(`http://127.0.0.1:${conn.port}/flights`, {
      headers: { Authorization: `Bearer ${conn.token}` },
    });
    return FlightList.parse(await res.json());
  } catch {
    return null;
  }
}
