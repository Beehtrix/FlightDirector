import { describe, expect, it } from 'vitest';
import {
  ClientMessage,
  CreateFlightRequest,
  DaemonReady,
  FlightInfo,
  parseMessage,
  ServerMessage,
} from './protocol.js';

describe('DaemonReady', () => {
  it('requires a valid port and a full-length token', () => {
    const token = 'a'.repeat(64);
    expect(DaemonReady.safeParse({ type: 'ready', port: 51234, token }).success).toBe(true);
    expect(DaemonReady.safeParse({ type: 'ready', port: 0, token }).success).toBe(false);
    expect(DaemonReady.safeParse({ type: 'ready', port: 51234, token: 'short' }).success).toBe(
      false,
    );
  });
});

describe('CreateFlightRequest', () => {
  it('accepts a Windows cwd with spaces and optional args', () => {
    const req = { cwd: 'C:\\Users\\Jane Doe\\My Repo', args: ['--permission-mode', 'auto'] };
    expect(CreateFlightRequest.parse(req)).toEqual(req);
    expect(CreateFlightRequest.parse({ cwd: 'D:\\repo' })).toEqual({ cwd: 'D:\\repo' });
  });

  it('rejects an empty cwd and non-string args', () => {
    expect(CreateFlightRequest.safeParse({ cwd: '' }).success).toBe(false);
    expect(CreateFlightRequest.safeParse({ cwd: 'C:\\x', args: [1] }).success).toBe(false);
  });
});

describe('FlightInfo', () => {
  it('allows a null or populated exit', () => {
    const base = { id: 'a', cwd: 'C:\\x', args: [], pid: 42 };
    expect(FlightInfo.safeParse({ ...base, exit: null }).success).toBe(true);
    expect(FlightInfo.safeParse({ ...base, exit: { exitCode: 1 } }).success).toBe(true);
    expect(FlightInfo.safeParse({ ...base, exit: { exitCode: 1.5 } }).success).toBe(false);
  });
});

describe('ClientMessage', () => {
  it('parses each client message type', () => {
    const msgs = [
      { type: 'attach', flightId: 'f1' },
      { type: 'detach', flightId: 'f1' },
      { type: 'input', flightId: 'f1', data: 'hello\r' },
      { type: 'resize', flightId: 'f1', cols: 120, rows: 40 },
    ];
    for (const m of msgs) expect(ClientMessage.parse(m)).toEqual(m);
  });

  it('rejects unknown types, bad sizes, and oversized input', () => {
    expect(ClientMessage.safeParse({ type: 'spawn', flightId: 'f1' }).success).toBe(false);
    expect(
      ClientMessage.safeParse({ type: 'resize', flightId: 'f1', cols: 0, rows: 10 }).success,
    ).toBe(false);
    expect(
      ClientMessage.safeParse({ type: 'input', flightId: 'f1', data: 'x'.repeat(65537) }).success,
    ).toBe(false);
  });
});

describe('ServerMessage', () => {
  it('parses snapshot, output, exited, and error', () => {
    const msgs = [
      { type: 'snapshot', flightId: 'f1', data: '\x1b[1mhi', cols: 80, rows: 24 },
      { type: 'output', flightId: 'f1', data: 'abc' },
      { type: 'exited', flightId: 'f1', exit: { exitCode: 0 } },
      { type: 'error', message: 'nope' },
    ];
    for (const m of msgs) expect(ServerMessage.parse(m)).toEqual(m);
  });
});

describe('parseMessage', () => {
  it('returns null for invalid JSON or schema failures', () => {
    expect(parseMessage(ClientMessage, '{not json')).toBeNull();
    expect(parseMessage(ClientMessage, '{"type":"attach"}')).toBeNull();
    expect(parseMessage(ClientMessage, '{"type":"attach","flightId":"f1"}')).toEqual({
      type: 'attach',
      flightId: 'f1',
    });
  });
});
