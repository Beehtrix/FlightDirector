import type { FlightInfo, MissionInfo, PermissionCard } from '@fd/shared';
import { SIGN_IN_UNKNOWN } from '@fd/shared';
import { describe, expect, it } from 'vitest';
import {
  ASSISTANT_INPUTS,
  ASSISTANT_TOOLS,
  type AssistantToolServices,
  callAssistantTool,
  DETAIL_LINES,
} from './assistant-tools.js';
import { UnknownFlightError } from './flights.js';

const flight = (id: string, more: Partial<FlightInfo> = {}): FlightInfo => ({
  id,
  cwd: 'C:\\work\\shop',
  args: [],
  pid: 1,
  exit: null,
  status: 'working',
  statusSince: 0,
  sessionId: null,
  hasConversation: false,
  muted: false,
  notice: null,
  name: null,
  color: '#4e94ce',
  worktree: null,
  stopped: false,
  crashSeen: false,
  hooksMissing: false,
  promptPending: false,
  ...more,
});

const ME = flight('me', { role: 'assistant', name: 'Assistant' });
const MISSION_ID = '5f0c2a8e-3b1d-4e6f-9a7b-1c2d3e4f5a6b';
const card = (id: string, flightId: string): PermissionCard => ({
  id,
  flightId,
  member: flightId,
  tool: 'Bash',
  summary: 'pnpm test',
  askedAt: 0,
});
const mission = (permissions: PermissionCard[] = []): MissionInfo =>
  ({
    id: MISSION_ID,
    name: 'Refunds',
    goal: 'Add refunds',
    repo: 'C:\\work\\shop',
    phase: 'working',
    permissions,
  }) as MissionInfo;

function services(over: Partial<AssistantToolServices> = {}): AssistantToolServices {
  return {
    flights: () => [ME, flight('a', { name: 'api', summary: 'Done with the API.' })],
    tail: (id, lines) => {
      if (id !== 'a') throw new UnknownFlightError(`unknown flight: ${id}`);
      return ['one', 'two', 'three'].slice(-lines);
    },
    missions: () => [],
    flightCards: () => [],
    settings: async () => ({ toastOnDone: true }),
    launches: async () => ({ launches: [] }),
    knownFolders: async () => ['C:\\work\\shop'],
    gitRoot: async (cwd) => (cwd.startsWith('C:\\work') ? 'C:\\work\\shop' : null),
    gitSummary: async () => null,
    issues: async () => [{ number: 3, title: 'Refunds fail' }],
    signIn: () => ({ ...SIGN_IN_UNKNOWN, known: true, loggedIn: true }),
    update: async () => ({ state: 'idle' }),
    ...over,
  };
}

const run = async (tool: string, args: Record<string, unknown> = {}, s = services()) => {
  const out = await callAssistantTool(s, ME, tool, args);
  return { ...out, json: out.isError ? null : JSON.parse(out.text) };
};

describe('the Assistant tools', () => {
  it('describes every tool with the arguments it checks', () => {
    expect(Object.keys(ASSISTANT_INPUTS).sort()).toEqual(ASSISTANT_TOOLS.map((t) => t.name).sort());
    for (const tool of ASSISTANT_TOOLS) {
      const told = Object.keys(tool.inputSchema.properties).sort();
      const checked = Object.keys(ASSISTANT_INPUTS[tool.name].shape).sort();
      expect([tool.name, checked]).toEqual([tool.name, told]);
    }
  });

  it('app_status lists the flights but not the Assistant itself or the sign-in flight', async () => {
    const s = services({
      flights: () => [
        ME,
        flight('a', { name: 'api', constellation: { id: MISSION_ID, name: 'c' } }),
        flight('s', { signIn: true }),
      ],
      missions: () => [mission([card('1', 'a')])],
      flightCards: () => [card('2', 'me'), card('3', 'b')],
    });
    const { json } = await run('app_status', {}, s);
    expect(json.flights.map((f: { id: string }) => f.id)).toEqual(['a']);
    expect(json.flights[0]).toMatchObject({ name: 'api', status: 'working', mission: 'Refunds' });
    expect(json.missions).toEqual([
      { id: MISSION_ID, name: 'Refunds', repo: 'C:\\work\\shop', phase: 'working' },
    ]);
    // Its own card is not one it reports.
    expect(json.cardsWaiting).toBe(2);
    expect(json.claudeCodeSignedIn).toBe(true);
  });

  it('app_status says when the sign-in is not known', async () => {
    const { json } = await run('app_status', {}, services({ signIn: () => SIGN_IN_UNKNOWN }));
    expect(json.claudeCodeSignedIn).toBe('unknown');
  });

  it('flight_detail gives the output tail and survives a git that fails', async () => {
    const s = services({
      gitSummary: async () => {
        throw new Error('git broke');
      },
    });
    const { json } = await run('flight_detail', { flight: 'a', lines: 2 }, s);
    expect(json).toMatchObject({ id: 'a', output: ['two', 'three'], git: null, exited: false });
    expect((await run('flight_detail', { flight: 'a' })).json.output).toHaveLength(3);
    expect(DETAIL_LINES.default).toBe(40);
  });

  it('refuses wrong arguments and unknown ids as errors the model can read', async () => {
    for (const [tool, args] of [
      ['flight_detail', {}],
      ['flight_detail', { flight: 'a', lines: 0 }],
      ['flight_detail', { flight: 'a', lines: 201 }],
      ['mission_detail', {}],
      ['list_issues', { repo: 'work\\shop' }],
    ] as const) {
      const out = await run(tool, args);
      expect([tool, out.isError]).toEqual([tool, true]);
      expect(out.text).toMatch(/was called with wrong arguments/);
    }
    expect((await run('flight_detail', { flight: 'nope' })).text).toMatch(/No flight has the id/);
    // Its own flight is not one it can look into.
    expect((await run('flight_detail', { flight: 'me' })).isError).toBe(true);
    expect((await run('mission_detail', { mission: 'nope' })).text).toMatch(/No mission/);
    expect((await run('start_launch')).text).toBe('Unknown tool: start_launch');
    expect((await run('constructor')).isError).toBe(true);
  });

  it('mission_detail, list_cards, get_settings, and list_launches read the app', async () => {
    const s = services({
      missions: () => [mission([card('1', 'a')])],
      flightCards: () => [card('2', 'me'), card('3', 'b')],
    });
    expect((await run('mission_detail', { mission: MISSION_ID }, s)).json.name).toBe('Refunds');
    const { json } = await run('list_cards', {}, s);
    expect(json.cards.map((c: { flight: string }) => c.flight).sort()).toEqual(['a', 'b']);
    expect(json.cards[0]).toMatchObject({ tool: 'Bash', wants: 'pnpm test' });
    expect((await run('get_settings')).json).toEqual({ toastOnDone: true });
    expect((await run('list_launches')).json).toEqual({ launches: [] });
  });

  it('list_issues reads the repo that holds the folder, and says when there is none', async () => {
    const { json } = await run('list_issues', { repo: 'C:\\work\\shop\\src' });
    expect(json).toEqual({
      repo: 'C:\\work\\shop',
      issues: [{ number: 3, title: 'Refunds fail' }],
    });
    const s = services({ knownFolders: async () => ['C:\\work\\shop', 'D:\\plain'] });
    const out = await run('list_issues', { repo: 'D:\\plain' }, s);
    expect(out.isError).toBe(true);
    expect(out.text).toMatch(/not in a git repo/);
  });

  it('list_issues runs nothing in a folder the app does not already know', async () => {
    const ran: string[] = [];
    const s = services({
      gitRoot: async (cwd) => {
        ran.push(cwd);
        return cwd;
      },
    });
    for (const repo of [
      'D:\\elsewhere',
      'C:\\work',
      'C:\\work\\shop-two',
      '\\\\evil\\share\\repo',
    ]) {
      const out = await run('list_issues', { repo }, s);
      expect([repo, out.isError]).toEqual([repo, true]);
    }
    expect(ran).toEqual([]);
    // A folder inside a known one is that repo's.
    expect((await run('list_issues', { repo: 'c:\\WORK\\shop\\src' }, s)).isError).toBeUndefined();
  });
});
