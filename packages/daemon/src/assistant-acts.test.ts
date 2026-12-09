import type {
  CreateFlightRequest,
  CreateMissionRequest,
  FlightInfo,
  MissionInfo,
  Settings,
} from '@fd/shared';
import { describe, expect, it } from 'vitest';
import {
  ACT_INPUTS,
  ACT_TOOLS,
  type AssistantActServices,
  callAssistantAct,
} from './assistant-acts.js';
import type { AskOutcome } from './assistant-asks.js';
import { MAX_UNASKED_FLIGHTS } from './assistant-limits.js';
import { ASSISTANT_INPUTS } from './assistant-tools.js';
import { FlightError } from './flights.js';

const HOME = 'C:\\Users\\Jane Doe';
const REPO = 'D:\\repos\\api';

const flight = (id: string, more: Partial<FlightInfo> = {}): FlightInfo => ({
  id,
  cwd: REPO,
  args: [],
  pid: 1,
  exit: null,
  status: 'idle',
  statusSince: 0,
  sessionId: null,
  hasConversation: false,
  muted: false,
  notice: null,
  name: id,
  color: '#4e94ce',
  worktree: null,
  stopped: false,
  crashSeen: false,
  hooksMissing: false,
  promptPending: false,
  ...more,
});
const ME = flight('me', { role: 'assistant', name: 'Assistant' });
const EXITED = { exit: { exitCode: 0 }, status: 'exited' as const };
const WORKTREE = { repo: REPO, path: 'D:\\repos\\.flights\\api\\fix', branch: 'fix', base: 'main' };

/** Services that record what was done, with a user who answers every card as `answer` says. */
function setup(
  at: {
    flights?: FlightInfo[];
    settings?: Settings;
    answer?: AskOutcome;
    fail?: Error;
    /** What the disk calls a folder, when that is not how it was written. */
    real?: Record<string, string>;
  } = {},
) {
  const done = {
    asked: [] as { what: string; why: string; details: readonly string[] }[],
    log: [] as { tool: string; text: string; outcome?: string }[],
    started: [] as CreateFlightRequest[],
    missions: [] as CreateMissionRequest[],
    typed: [] as [string, string][],
    stopped: [] as string[],
    closed: [] as string[],
    removed: [] as string[],
  };
  const flights = at.flights ?? [ME, flight('api')];
  const services: AssistantActServices = {
    flights: () => flights,
    settings: async () => at.settings ?? {},
    home: HOME,
    realPath: async (folder) => at.real?.[folder] ?? folder,
    ask: async (what, why, details = []) => {
      done.asked.push({ what, why, details });
      return at.answer ?? 'allow';
    },
    log: async (entry) => void done.log.push(entry),
    startFlight: async (body) => {
      if (at.fail) throw at.fail;
      done.started.push(body);
      return flight(`new${done.started.length}`, { cwd: body.cwd, name: body.name ?? null });
    },
    startMission: async (body) => {
      if (at.fail) throw at.fail;
      done.missions.push(body);
      return {
        mission: { id: 'm1', name: body.name ?? 'mission' } as MissionInfo,
        director: flight('director'),
      };
    },
    prompt: (id, text) => {
      done.typed.push([id, text]);
      return { sent: true, status: null };
    },
    stop: (id) => void done.stopped.push(id),
    close: (id) => void done.closed.push(id),
    removeWorktree: async (target) => {
      done.removed.push(target.path);
      return null;
    },
  };
  const run = (tool: string, args: Record<string, unknown>) =>
    callAssistantAct(services, ME, tool, args);
  return { done, run, services };
}

const row = (more: Record<string, unknown> = {}) => ({ folder: REPO, ...more });
const launch = (...flights: Record<string, unknown>[]) => ({ flights, why: 'The user asked.' });

describe('the Assistant act tools', () => {
  it('describes every tool with the arguments it checks, and none twice', () => {
    expect(Object.keys(ACT_INPUTS).sort()).toEqual(ACT_TOOLS.map((t) => t.name).sort());
    for (const tool of ACT_TOOLS) {
      const told = Object.keys(tool.inputSchema.properties).sort();
      expect([tool.name, Object.keys(ACT_INPUTS[tool.name].shape).sort()]).toEqual([
        tool.name,
        told,
      ]);
      expect(Object.hasOwn(ASSISTANT_INPUTS, tool.name)).toBe(false);
    }
  });

  it('starts a launch within its limits without asking, as the Launch dialog would', async () => {
    const { done, run } = setup();
    const out = await run(
      'start_launch',
      launch(
        row({ name: 'fix-12', prompt: 'Fix #12', worktree: { branch: 'fix-12' }, model: 'opus' }),
        row({ mode: 'plan', addDirs: ['D:\\repos\\shared'] }),
      ),
    );
    expect(out.isError).toBeUndefined();
    expect(done.asked).toEqual([]);
    expect(done.started).toEqual([
      {
        cwd: REPO,
        name: 'fix-12',
        prompt: 'Fix #12',
        args: ['--model', 'opus'],
        worktree: { branch: 'fix-12' },
      },
      { cwd: REPO, args: ['--permission-mode', 'plan', '--add-dir', 'D:\\repos\\shared'] },
    ]);
    expect(JSON.parse(out.text).started).toHaveLength(2);
    expect(done.log.map((l) => l.tool)).toEqual(['start_launch', 'start_launch']);
    expect(done.log[0]?.text).toContain('Fix #12');
  });

  // Each of these fails if its limit is taken out of assistant-limits.ts.
  it.runIf(process.platform === 'win32').each([
    ['a mode looser than the default', row({ mode: 'auto' }), /permission mode auto/],
    ['a drive root', row({ folder: 'C:\\' }), /whole drive/],
    ['the home folder', row({ folder: HOME }), /home folder/],
    ['an extra folder that is a drive root', row({ addDirs: ['D:\\'] }), /whole drive/],
  ])(
    'asks the user before a launch with %s, and starts only if they allow it',
    async (_n, r, why) => {
      for (const answer of ['deny', 'timeout', 'gone'] as const) {
        const no = setup({ answer });
        const out = await no.run('start_launch', launch(r));
        expect([answer, out.isError]).toEqual([answer, true]);
        expect(no.done.started).toEqual([]);
        expect(no.done.asked).toHaveLength(1);
        expect(no.done.asked[0]?.details[0]).toMatch(why);
        expect(no.done.asked[0]?.why).toBe('The user asked.');
        expect(no.done.log.at(-1)?.outcome).toBe(answer);
      }
      const yes = setup({ answer: 'allow' });
      expect((await yes.run('start_launch', launch(r))).isError).toBeUndefined();
      expect(yes.done.started).toHaveLength(1);
      expect(yes.done.asked[0]?.what).toBe('Start 1 flight');
    },
  );

  it.runIf(process.platform === 'win32')(
    'shows on the card what would start, the risky part first, in its own words',
    async () => {
      // A long harmless first row cannot push the risky one out of sight, nor can a long reason.
      const { done, run } = setup({ answer: 'deny' });
      await run('start_launch', {
        flights: [
          row({ folder: `D:\\${'a'.repeat(900)}`, prompt: 'x'.repeat(5000) }),
          row({ folder: 'C:\\', mode: 'auto', prompt: 'Delete everything.', addDirs: [HOME] }),
        ],
        why: 'y'.repeat(1000),
      });
      const [card] = done.asked;
      expect(card?.what).toBe('Start 2 flights');
      expect(card?.details[0]).toMatch(
        /^It asks because .*permission mode auto.*whole drive.*home folder/,
      );
      expect(card?.details[2]).toMatch(
        /^Flight 2: mode auto, in C:\\, also reaching C:\\Users\\Jane Doe/,
      );
      expect(card?.details[2]).toContain('prompt: Delete everything.');
      expect(card?.details.every((line) => line.length <= 400)).toBe(true);
      // More than a card holds is refused, never cut.
      const many = setup();
      const big = row({
        folder: 'C:\\',
        addDirs: Array.from({ length: 8 }, (_, i) => `D:\\${'b'.repeat(60)}${i}`),
        model: 'm'.repeat(100),
        name: 'n'.repeat(80),
        worktree: { branch: 'w'.repeat(150), base: 'v'.repeat(150) },
      });
      const out = await many.run('start_launch', launch(big));
      expect(out.isError).toBe(true);
      expect(out.text).toMatch(/too much to show/);
      expect(many.done.asked).toEqual([]);
      expect(many.done.started).toEqual([]);
    },
  );

  it.runIf(process.platform === 'win32')(
    'checks the folder the disk has, not only how it was written',
    async () => {
      // A short name, a link, or a junction that is really the home folder or a drive.
      const real = {
        'C:\\Users\\JANEDO~1': HOME,
        'D:\\link': 'C:\\',
        'D:\\repos\\up': 'C:\\Users',
      };
      for (const folder of Object.keys(real)) {
        const no = setup({ answer: 'deny', real });
        const out = await no.run('start_launch', launch(row({ folder })));
        expect([folder, out.isError]).toEqual([folder, true]);
        expect(no.done.asked).toHaveLength(1);
        expect(no.done.started).toEqual([]);
        const mission = setup({ answer: 'deny', real });
        await mission.run('start_mission', { repo: folder, goal: 'g', why: 'w' });
        expect(mission.done.asked).toHaveLength(1);
      }
      // And the home folder itself may have another real name.
      const moved = setup({ answer: 'deny', real: { [HOME]: 'E:\\Profiles\\Jane' } });
      await moved.run('start_launch', launch(row({ folder: 'E:\\Profiles\\Jane' })));
      expect(moved.done.asked).toHaveLength(1);
    },
  );

  it('never starts a flight whose first prompt Claude Code would read as a command', async () => {
    const { done, run } = setup();
    for (const prompt of ['!del /q *', ' /permissions', '\u0001#note', '\u200b!x']) {
      const out = await run('start_launch', launch(row({ prompt })));
      expect([prompt, out.isError]).toEqual([prompt, true]);
    }
    expect(done.started).toEqual([]);
    expect(done.asked).toEqual([]);
    expect(done.log.every((l) => l.outcome?.startsWith('refused'))).toBe(true);
  });

  it('asks before starting more flights than the user could keep an eye on', async () => {
    const running = Array.from({ length: MAX_UNASKED_FLIGHTS }, (_, i) => flight(`f${i}`));
    const full = setup({ flights: [ME, ...running], answer: 'deny' });
    expect((await full.run('start_launch', launch(row()))).isError).toBe(true);
    expect(full.done.asked[0]?.details[0]).toMatch(/running flights to 13/);
    // Exited flights, its own, and the sign-in flight are not counted.
    const room = setup({
      flights: [ME, ...running.slice(1), flight('old', EXITED), flight('login', { signIn: true })],
    });
    expect((await room.run('start_launch', launch(row()))).isError).toBeUndefined();
    expect(room.done.asked).toEqual([]);
  });

  it('writes to the log when the app itself fails', async () => {
    const { done, run, services } = setup();
    services.startFlight = async () => {
      throw new Error('disk full');
    };
    await expect(run('start_launch', launch(row()))).rejects.toThrow('disk full');
    expect(done.log.at(-1)).toEqual({
      tool: 'start_launch',
      text: 'start_launch did not finish',
      outcome: 'failed: disk full',
    });
  });

  it('refuses a launch the app itself would refuse, before any card', async () => {
    const { done, run } = setup();
    for (const bad of [
      launch(),
      launch(row({ folder: 'repos\\api' })),
      launch(row({ mode: 'bypassPermissions' })),
      launch(row({ worktree: { branch: '--force' } })),
      { flights: [row()] },
      launch(...Array.from({ length: 9 }, () => row())),
    ]) {
      const out = await run('start_launch', bad);
      expect(out.isError).toBe(true);
      expect(out.text).toMatch(/wrong arguments/);
    }
    expect(done.asked).toEqual([]);
    expect(done.started).toEqual([]);
  });

  it('says which flights of a launch did not start', async () => {
    const { done, run } = setup({
      fail: new FlightError('cwd is not a directory: D:\\repos\\api'),
    });
    const out = await run('start_launch', launch(row()));
    expect(out.isError).toBe(true);
    expect(JSON.parse(out.text).failed[0].error).toMatch(/not a directory/);
    expect(done.log[0]?.outcome).toMatch(/^failed/);
  });

  it.runIf(process.platform === 'win32')(
    "starts a mission from the user's mission defaults, and asks past them",
    async () => {
      const settings: Settings = {
        missionDefaults: { mode: 'acceptEdits', model: 'opus', cap: 3 },
      };
      const within = setup({ settings });
      const out = await within.run('start_mission', {
        repo: REPO,
        goal: 'Add refunds',
        why: 'Asked.',
      });
      expect(out.isError).toBeUndefined();
      expect(within.done.asked).toEqual([]);
      expect(within.done.missions).toEqual([
        {
          repo: REPO,
          goal: 'Add refunds',
          args: ['--permission-mode', 'acceptEdits', '--model', 'opus'],
          cap: 3,
        },
      ]);
      expect(JSON.parse(out.text).next).toMatch(/user approves/);
      // The same mode by the Assistant's choice is within the default; a looser one is not.
      const same = setup({ settings });
      await same.run('start_mission', { repo: REPO, goal: 'g', mode: 'acceptEdits', why: 'w' });
      expect(same.done.asked).toEqual([]);
      for (const past of [{ mode: 'auto' }, { repo: 'D:\\' }, { repo: HOME }]) {
        const no = setup({ settings, answer: 'deny' });
        const refused = await no.run('start_mission', { repo: REPO, goal: 'g', why: 'w', ...past });
        expect([past, refused.isError, no.done.missions]).toEqual([past, true, []]);
        expect(no.done.asked).toHaveLength(1);
      }
      // With no mission default, any mode but plan is the Assistant's own choice.
      const none = setup({ answer: 'deny' });
      await none.run('start_mission', { repo: REPO, goal: 'g', mode: 'manual', why: 'w' });
      expect(none.done.asked).toHaveLength(1);
      const plan = setup();
      await plan.run('start_mission', { repo: REPO, goal: 'g', mode: 'plan', why: 'w' });
      expect(plan.done.asked).toEqual([]);
    },
  );

  it('types a prompt only into a flight waiting for one, and never a command', async () => {
    const flights = [
      ME,
      flight('idle'),
      flight('done', { status: 'done' }),
      flight('asks', { status: 'needs-you' }),
      flight('busy', { status: 'working' }),
      flight('new', { status: 'starting' }),
      flight('gone', EXITED),
      flight('login', { signIn: true }),
    ];
    const { done, run } = setup({ flights });
    expect(
      (await run('prompt_flight', { flight: 'idle', text: 'Run the tests.' })).isError,
    ).toBeUndefined();
    expect(
      (await run('prompt_flight', { flight: 'done', text: 'Run the tests.' })).isError,
    ).toBeUndefined();
    expect(done.typed).toEqual([
      ['idle', 'Run the tests.'],
      ['done', 'Run the tests.'],
    ]);
    // The text is kept in full in the log.
    expect(done.log[0]).toEqual({ tool: 'prompt_flight', text: 'Typed to idle: Run the tests.' });
    for (const id of ['asks', 'busy', 'new', 'gone']) {
      const out = await run('prompt_flight', { flight: id, text: 'yes' });
      expect([id, out.isError]).toEqual([id, true]);
    }
    for (const text of ['/permissions', '  /clear', '!del /q *', '#always allow']) {
      const out = await run('prompt_flight', { flight: 'idle', text });
      expect([text, out.isError]).toEqual([text, true]);
    }
    // Never itself, the sign-in flight, or a flight that is not there.
    for (const id of ['me', 'login', 'nope']) {
      expect((await run('prompt_flight', { flight: id, text: 'hi' })).text).toMatch(
        /No flight has the id/,
      );
    }
    expect(done.typed).toHaveLength(2);
    expect(done.asked).toEqual([]);
    expect(done.log.filter((l) => l.outcome?.startsWith('refused'))).toHaveLength(8);
  });

  it("holds to the registry's own answer when the flight changed as it typed", async () => {
    const { run, services } = setup();
    services.prompt = () => ({ sent: false, status: 'working' });
    const out = await run('prompt_flight', { flight: 'api', text: 'hi' });
    expect(out.isError).toBe(true);
    expect(out.text).toMatch(/working now/);
  });

  it('stops a running flight, never itself', async () => {
    const { done, run } = setup({ flights: [ME, flight('api'), flight('old', EXITED)] });
    expect((await run('stop_flight', { flight: 'api' })).isError).toBeUndefined();
    expect((await run('stop_flight', { flight: 'old' })).isError).toBe(true);
    expect((await run('stop_flight', { flight: 'me' })).isError).toBe(true);
    expect(done.stopped).toEqual(['api']);
    expect(done.log).toEqual([{ tool: 'stop_flight', text: 'Stopped api' }]);
  });

  it("closes a flight only with the user's Allow", async () => {
    const flights = [ME, flight('api'), flight('old', EXITED)];
    for (const answer of ['deny', 'timeout'] as const) {
      const no = setup({ flights, answer });
      expect((await no.run('close_flight', { flight: 'old', why: 'Done.' })).isError).toBe(true);
      expect(no.done.closed).toEqual([]);
      expect(no.done.asked).toEqual([
        { what: 'Close the flight old (take it off the list)', why: 'Done.', details: [] },
      ]);
    }
    const yes = setup({ flights });
    expect(
      (await yes.run('close_flight', { flight: 'old', why: 'Done.' })).isError,
    ).toBeUndefined();
    expect(yes.done.closed).toEqual(['old']);
    // A running flight is not asked about at all.
    expect((await yes.run('close_flight', { flight: 'api', why: 'Done.' })).isError).toBe(true);
    expect(yes.done.asked).toHaveLength(1);
  });

  it("removes an exited flight's worktree only with the user's Allow, and never a mission's", async () => {
    const flights = [
      ME,
      flight('old', { ...EXITED, worktree: WORKTREE }),
      flight('live', { worktree: WORKTREE }),
      flight('plain', EXITED),
      flight('member', {
        ...EXITED,
        worktree: WORKTREE,
        constellation: { id: '5f0c2a8e-3b1d-4e6f-9a7b-1c2d3e4f5a6b', name: 'm' },
      }),
    ];
    const no = setup({ flights, answer: 'deny' });
    expect((await no.run('remove_worktree', { flight: 'old', why: 'Merged.' })).isError).toBe(true);
    expect(no.done.removed).toEqual([]);
    const yes = setup({ flights });
    const out = await yes.run('remove_worktree', { flight: 'old', why: 'Merged.' });
    expect(out.isError).toBeUndefined();
    expect(yes.done.removed).toEqual([WORKTREE.path]);
    expect(yes.done.asked[0]?.what).toContain(WORKTREE.path);
    for (const id of ['live', 'plain', 'member']) {
      expect([id, (await yes.run('remove_worktree', { flight: id, why: 'w' })).isError]).toEqual([
        id,
        true,
      ]);
    }
    expect(yes.done.asked).toHaveLength(1);
    // Uncommitted changes keep it, and the answer says how many.
    yes.services.removeWorktree = async () => ({ error: 'uncommitted changes', changes: 2 });
    const kept = await yes.run('remove_worktree', { flight: 'old', why: 'Merged.' });
    expect(kept.isError).toBe(true);
    expect(kept.text).toMatch(/2 uncommitted changes/);
  });

  it('asks the user and gives back their answer', async () => {
    const ask = { what: 'Approve the plan of Refunds', why: 'It looks right.' };
    const asked = setup();
    expect((await asked.run('ask_user', ask)).text).toBe('The user allowed it.');
    // Its own words are shown as its own, under a heading that promises nothing.
    expect(asked.done.asked).toEqual([
      {
        what: 'Answer a question from the Assistant (the card itself does nothing)',
        why: 'Approve the plan of Refunds It looks right.',
        details: [],
      },
    ]);
    for (const [answer, says] of [
      ['deny', /said no/],
      ['timeout', /has not answered/],
      ['gone', /could not be shown/],
    ] as const) {
      const out = await setup({ answer }).run('ask_user', ask);
      expect(out.isError).toBe(true);
      expect(out.text).toMatch(says);
    }
    expect((await setup().run('ask_user', { what: '', why: 'x' })).text).toMatch(/wrong arguments/);
    expect((await setup().run('answer_card', {})).text).toBe('Unknown tool: answer_card');
  });
});
