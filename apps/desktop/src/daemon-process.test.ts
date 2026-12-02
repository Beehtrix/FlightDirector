import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterEach, describe, expect, it, vi } from 'vitest';

// daemon-process.ts starts the daemon with Electron's app; only daemonFlights is tested here.
vi.mock('electron', () => ({ app: {} }));

const { daemonFlights } = await import('./daemon-process.js');

let server: Server | undefined;
afterEach(() => {
  server?.closeAllConnections();
  server?.close();
  server = undefined;
});

/** A daemon stand-in on a free port; `answer` decides what a request gets, if anything. */
async function listen(answer: Parameters<typeof createServer>[1]) {
  server = createServer(answer);
  await new Promise<void>((resolve) => server?.listen(0, '127.0.0.1', resolve));
  return { port: (server.address() as AddressInfo).port, token: 't'.repeat(32), devCwds: [] };
}

describe('daemonFlights', () => {
  it('reads the flight list with the token', async () => {
    let auth: string | undefined;
    const conn = await listen((req, res) => {
      auth = req.headers.authorization;
      res.setHeader('Content-Type', 'application/json').end('[]');
    });
    expect(await daemonFlights(conn)).toEqual([]);
    expect(auth).toBe(`Bearer ${conn.token}`);
  });

  it('gives up on a daemon that never answers, so Quit is never left waiting', async () => {
    const conn = await listen(() => {});
    const started = Date.now();
    expect(await daemonFlights(conn, 200)).toBeNull();
    expect(Date.now() - started).toBeLessThan(5000);
  });

  it('is null when the daemon is gone or answers with something else', async () => {
    const conn = await listen((_req, res) => res.end('{"error":"nope"}'));
    expect(await daemonFlights(conn)).toBeNull();
    server?.close();
    expect(await daemonFlights(conn)).toBeNull();
  });
});
