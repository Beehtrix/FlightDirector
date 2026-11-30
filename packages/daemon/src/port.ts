import type http from 'node:http';
import type { AddressInfo } from 'node:net';

/**
 * Ports that browsers and Node's fetch refuse to connect to (the fetch spec's bad ports, which
 * Chromium also blocks as ERR_UNSAFE_PORT). The OS can hand one out for port 0 when its dynamic
 * range is widened, as Hyper-V, WSL, and Docker often do.
 */
const BAD_PORTS = new Set([
  1, 7, 9, 11, 13, 15, 17, 19, 20, 21, 22, 23, 25, 37, 42, 43, 53, 69, 77, 79, 87, 95, 101, 102,
  103, 104, 109, 110, 111, 113, 115, 117, 119, 123, 135, 137, 139, 143, 161, 179, 389, 427, 465,
  512, 513, 514, 515, 526, 530, 531, 532, 540, 548, 554, 556, 563, 587, 601, 636, 989, 990, 993,
  995, 1719, 1720, 1723, 2049, 3659, 4045, 4190, 5060, 5061, 6000, 6566, 6665, 6666, 6667, 6668,
  6669, 6679, 6697, 10080,
]);

export function isBadPort(port: number): boolean {
  return BAD_PORTS.has(port);
}

const LISTEN_TRIES = 10;

function listenOnce(server: http.Server): Promise<number> {
  return new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => {
      server.off('error', reject);
      resolve((server.address() as AddressInfo).port);
    });
  });
}

/**
 * Listens on 127.0.0.1 on a port the OS picks, picking again while that port is one the UI could
 * not reach. Resolves with the port.
 */
export async function listenLocal(
  server: http.Server,
  bad: (port: number) => boolean = isBadPort,
): Promise<number> {
  for (let attempt = 1; ; attempt++) {
    const port = await listenOnce(server);
    if (!bad(port)) return port;
    await new Promise<void>((resolve) => server.close(() => resolve()));
    if (attempt >= LISTEN_TRIES) throw new Error(`no usable port after ${attempt} tries`);
  }
}
