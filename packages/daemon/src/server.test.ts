import type { AddressInfo } from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { FlightRegistry, type PtyLike } from './flights.js';
import { LayoutStore } from './layouts.js';
import { createDaemonServer } from './server.js';

const TOKEN = 't'.repeat(64);
let base: string;
let close: () => Promise<void>;
let registry: FlightRegistry;

const idlePty: PtyLike = {
  pid: 1,
  onData: () => ({ dispose: () => {} }),
  onExit: () => ({ dispose: () => {} }),
  write: () => {},
  resize: () => {},
  kill: () => {},
};

beforeEach(async () => {
  registry = new FlightRegistry(
    () => idlePty,
    () => true,
  );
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

describe('hooks API', () => {
  it('feeds hook events to the flight and answers 200 with an empty object', async () => {
    // Absolute on every platform, with spaces.
    const { id } = registry.create(path.join(os.tmpdir(), 'Jane Doe', 'repo'));
    const res = await call('POST', `/hooks/${id}`, {
      hook_event_name: 'UserPromptSubmit',
      session_id: 'abc',
      prompt: 'hi',
    });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({});
    expect(registry.list()[0]).toMatchObject({ status: 'working', sessionId: 'abc' });
  });

  it('answers 200 for an unknown flight, 400 for a bad payload, 401 without the token', async () => {
    expect((await call('POST', '/hooks/nope', { hook_event_name: 'Stop' })).status).toBe(200);
    expect((await call('POST', '/hooks/nope', { nope: 1 })).status).toBe(400);
    const unauthorized = await call(
      'POST',
      '/hooks/nope',
      { hook_event_name: 'Stop' },
      'x'.repeat(64),
    );
    expect(unauthorized.status).toBe(401);
  });
});
