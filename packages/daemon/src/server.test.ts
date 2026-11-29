import type { AddressInfo } from 'node:net';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { FlightRegistry } from './flights.js';
import { LayoutStore } from './layouts.js';
import { createDaemonServer } from './server.js';

const TOKEN = 't'.repeat(64);
let base: string;
let close: () => Promise<void>;

beforeEach(async () => {
  const registry = new FlightRegistry(() => {
    throw new Error('no flights in these tests');
  });
  const server = createDaemonServer(TOKEN, registry, new LayoutStore(null));
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  close = () => new Promise((r) => server.close(() => r()));
});
afterEach(() => close());

function call(method: string, path: string, body?: unknown, token = TOKEN) {
  return fetch(`${base}${path}`, {
    method,
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
}

describe('layouts API', () => {
  it('stores and returns the layouts state', async () => {
    expect(await (await call('GET', '/layouts')).json()).toEqual({ last: null, saved: [] });
    const state = { last: { grid: {} }, saved: [{ name: 'Two up', layout: { grid: {} } }] };
    expect((await call('PUT', '/layouts', state)).status).toBe(200);
    expect(await (await call('GET', '/layouts')).json()).toEqual(state);
  });

  it('rejects invalid bodies, wrong methods, and a bad token', async () => {
    expect((await call('PUT', '/layouts', { last: 1, saved: [] })).status).toBe(400);
    expect((await call('POST', '/layouts', {})).status).toBe(405);
    expect((await call('GET', '/nope')).status).toBe(404);
    expect((await call('GET', '/layouts', undefined, 'x'.repeat(64))).status).toBe(401);
  });
});

describe('flights API', () => {
  it('rejects disallowed claude args before spawning', async () => {
    const res = await call('POST', '/flights', {
      cwd: 'C:\\x',
      args: ['--settings', 'C:\\e.json'],
    });
    expect(res.status).toBe(400);
    expect((await res.json()).error).toMatch(/not allowed/);
  });
});
