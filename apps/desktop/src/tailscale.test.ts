import path from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import {
  findTailscale,
  parseServeStatus,
  phoneServe,
  type RunTailscale,
  SERVE_OFF_ARGS,
  SERVE_STATUS_ARGS,
  serveOnArgs,
} from './tailscale.js';

const serving = (port: number, extra: Record<string, unknown> = {}) =>
  JSON.stringify({
    TCP: { '443': { HTTPS: true }, '8443': { HTTPS: true } },
    Web: {
      // Something else of the user's on the tailnet name: never read as the phone's.
      'pc.tail1234.ts.net:443': { Handlers: { '/': { Proxy: 'http://127.0.0.1:3000' } } },
      'pc.tail1234.ts.net:8443': { Handlers: { '/': { Proxy: `http://127.0.0.1:${port}` } } },
    },
    AllowFunnel: { 'pc.tail1234.ts.net:443': true },
    ...extra,
  });

describe('parseServeStatus', () => {
  it('finds the phone port sent to the phone listener, and the address a phone opens', () => {
    expect(parseServeStatus(serving(4567), 4567)).toEqual({
      serving: true,
      url: 'https://pc.tail1234.ts.net:8443',
      funnel: false,
    });
  });

  it('is not serving when the port goes somewhere else, or nothing is set up', () => {
    expect(parseServeStatus(serving(4567), 9999)).toMatchObject({ serving: false, url: null });
    expect(parseServeStatus(serving(4567), null)).toMatchObject({ serving: false, url: null });
    expect(parseServeStatus('{}', 4567)).toEqual({ serving: false, url: null, funnel: false });
    expect(parseServeStatus('not json', 4567)).toEqual({
      serving: false,
      url: null,
      funnel: false,
    });
    // The user's own Serve on 443, with Funnel, is not the phone's.
    const others = JSON.stringify({
      Web: { 'pc.tail1234.ts.net:443': { Handlers: { '/': { Proxy: 'http://127.0.0.1:4567' } } } },
      AllowFunnel: { 'pc.tail1234.ts.net:443': true },
    });
    expect(parseServeStatus(others, 4567)).toEqual({ serving: false, url: null, funnel: false });
  });

  it('is not serving when the phone port has more than the one handler', () => {
    const two = JSON.stringify({
      Web: {
        'pc.tail1234.ts.net:8443': {
          Handlers: {
            '/': { Proxy: 'http://127.0.0.1:4567' },
            '/files': { Path: 'C:\\Users' },
          },
        },
      },
    });
    expect(parseServeStatus(two, 4567).serving).toBe(false);
  });

  it('says when Funnel is on for the phone port', () => {
    const funnel = serving(4567, { AllowFunnel: { 'pc.tail1234.ts.net:8443': true } });
    expect(parseServeStatus(funnel, 4567)).toMatchObject({ serving: true, funnel: true });
  });
});

describe('the tailscale commands', () => {
  it('are three fixed argument arrays, the port the only thing that varies', () => {
    expect(SERVE_STATUS_ARGS).toEqual(['serve', 'status', '--json']);
    expect(serveOnArgs(4567)).toEqual(['serve', '--bg', '--https=8443', 'http://127.0.0.1:4567']);
    expect(SERVE_OFF_ARGS).toEqual(['serve', '--https=8443', 'off']);
  });

  it('finds tailscale.exe on PATH, else in its install folder', async () => {
    const on = path.join('D:', 'Tools Folder', 'tailscale.exe');
    const installed = path.join('C:', 'Program Files', 'Tailscale', 'tailscale.exe');
    const env = {
      PATH: ['relative', path.dirname(on)].join(path.delimiter),
      ProgramFiles: path.join('C:', 'Program Files'),
    };
    expect(await findTailscale(env, async (f) => f === path.resolve(on))).toBe(path.resolve(on));
    expect(await findTailscale(env, async (f) => f === path.resolve(installed))).toBe(
      path.resolve(installed),
    );
    expect(await findTailscale(env, async () => false)).toBeNull();
  });
});

describe('phoneServe', () => {
  const ok = (stdout: string) => ({ ok: true, stdout, stderr: '' });

  it('says Tailscale is not installed, and runs nothing', async () => {
    const run = vi.fn<RunTailscale>();
    expect(await phoneServe(null, 4567, 'on', run)).toEqual({
      installed: false,
      serving: false,
      url: null,
      funnel: false,
      error: null,
    });
    expect(run).not.toHaveBeenCalled();
  });

  it('only reads when asked for the status', async () => {
    const run = vi.fn<RunTailscale>(async () => ok(serving(4567)));
    expect(await phoneServe('ts.exe', 4567, null, run)).toMatchObject({ serving: true });
    expect(run.mock.calls.map((c) => c[1])).toEqual([SERVE_STATUS_ARGS]);
  });

  it("turns the phone port on to the daemon's port, then reads", async () => {
    const run = vi.fn<RunTailscale>(async (_exe, args) =>
      ok(args[1] === 'status' ? serving(4567) : ''),
    );
    expect(await phoneServe('ts.exe', 4567, 'on', run)).toMatchObject({
      serving: true,
      error: null,
    });
    expect(run.mock.calls.map((c) => c[1])).toEqual([serveOnArgs(4567), SERVE_STATUS_ARGS]);
  });

  it('turns it off with the one fixed command', async () => {
    const run = vi.fn<RunTailscale>(async () => ok('{}'));
    expect(await phoneServe('ts.exe', null, 'off', run)).toMatchObject({ serving: false });
    expect(run.mock.calls.map((c) => c[1])).toEqual([SERVE_OFF_ARGS, SERVE_STATUS_ARGS]);
  });

  it('never points Serve anywhere without a port from the daemon', async () => {
    const run = vi.fn<RunTailscale>(async () => ok('{}'));
    const status = await phoneServe('ts.exe', null, 'on', run);
    expect(status.error).toMatch(/not on/);
    expect(run.mock.calls.map((c) => c[1])).toEqual([SERVE_STATUS_ARGS]);
  });

  it("reports tailscale's own words when a command fails", async () => {
    const run = vi.fn<RunTailscale>(async (_exe, args) =>
      args[1] === 'status'
        ? ok('{}')
        : { ok: false, stdout: '', stderr: 'Serve is not enabled on your tailnet.\nmore' },
    );
    expect((await phoneServe('ts.exe', 4567, 'on', run)).error).toBe(
      'Serve is not enabled on your tailnet.',
    );
  });
});
