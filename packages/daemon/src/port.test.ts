import http from 'node:http';
import { describe, expect, it } from 'vitest';
import { isBadPort, listenLocal } from './port.js';

describe('isBadPort', () => {
  it('matches the ports fetch and browsers refuse, and nothing in the usual dynamic range', () => {
    for (const port of [6000, 6665, 6669, 10080]) expect(isBadPort(port)).toBe(true);
    for (const port of [1024, 5999, 49152, 65535]) expect(isBadPort(port)).toBe(false);
  });
});

describe('listenLocal', () => {
  it('listens again when the OS hands out a bad port', async () => {
    const server = http.createServer((_req, res) => res.end('ok'));
    const refused: number[] = [];
    const port = await listenLocal(server, (p) => {
      if (refused.length < 2) {
        refused.push(p);
        return true;
      }
      return false;
    });
    try {
      expect(refused).toHaveLength(2);
      expect(server.listening).toBe(true);
      expect(await (await fetch(`http://127.0.0.1:${port}/`)).text()).toBe('ok');
    } finally {
      await new Promise<void>((r) => server.close(() => r()));
    }
  });
});
