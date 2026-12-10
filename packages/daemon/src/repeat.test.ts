import type { FlightInfo, FlightStatus, Settings } from '@fd/shared';
import { beforeEach, describe, expect, it } from 'vitest';
import { ChangeJournal } from './changes.js';
import { RequestError } from './errors.js';
import { RepeatService } from './repeat.js';

const MIN = 60_000;
let now: number;
let flights: FlightInfo[];
let settings: Settings;
let typed: string[];
let drafting: boolean;
let asks: number;
let log: { text: string; outcome?: string }[];
let journal: ChangeJournal;
let repeat: RepeatService;

const flight = (id: string, status: FlightStatus, more: Partial<FlightInfo> = {}): FlightInfo => ({
  id,
  cwd: `C:\\repos\\${id}`,
  args: [],
  pid: 1,
  exit: null,
  status,
  statusSince: now,
  sessionId: null,
  hasConversation: false,
  muted: false,
  notice: null,
  name: id,
  color: '#abcdef',
  worktree: null,
  stopped: false,
  crashSeen: false,
  hooksMissing: false,
  promptPending: false,
  ...more,
});

/** The Assistant's flight, as the board has it now. */
const me = () => flights.find((f) => f.role === 'assistant') as FlightInfo;
/** Change the Assistant's status, as its hooks would. */
function assistant(status: FlightStatus, more: Partial<FlightInfo> = {}) {
  flights = flights.map((f) =>
    f.role === 'assistant' ? { ...f, status, statusSince: now, ...more } : f,
  );
  look();
}
/** Change a flight of the user's. */
function work(id: string, status: FlightStatus) {
  flights = flights.map((f) => (f.id === id ? { ...f, status, statusSince: now } : f));
  look();
}
function look() {
  journal.observe({ flights, missions: [], cards: [], asks: [] });
  repeat.flightsChanged();
}

function service() {
  return new RepeatService({
    flights: () => flights,
    missions: () => [],
    hasDraft: () => drafting,
    type: (id, text) => {
      const f = flights.find((x) => x.id === id);
      if (!f || f.exit || !['idle', 'done'].includes(f.status)) return false;
      typed.push(text);
      return true;
    },
    asksWaiting: () => asks,
    settings: {
      get: async () => settings,
      put: async (next) => {
        settings = next;
      },
    },
    journal,
    log: async (entry) => void log.push(entry),
    now: () => now,
  });
}

beforeEach(async () => {
  now = 1_000_000;
  flights = [flight('me', 'idle', { role: 'assistant' }), flight('a', 'working')];
  settings = {};
  typed = [];
  drafting = false;
  asks = 0;
  log = [];
  journal = new ChangeJournal({ now: () => now });
  repeat = service();
  await repeat.load();
  look();
});

describe('setting a repeat', () => {
  it('is kept in the settings, and refuses what cannot repeat', async () => {
    const state = await repeat.set({ action: 'needs-me', minutes: 15 });
    expect(state.repeat).toEqual({ action: 'needs-me', minutes: 15 });
    expect(settings.assistant?.repeat).toEqual({ action: 'needs-me', minutes: 15 });
    await expect(repeat.set({ action: 'nothing', minutes: 15 })).rejects.toThrow(RequestError);
    // A prompt left for the user to finish, and one with {repo} but no repo.
    await expect(repeat.set({ action: 'mission', minutes: 15 })).rejects.toThrow(/finish/);
    settings = { assistant: { quickActions: [{ name: 'Repo', prompt: 'Look at {repo}.' }] } };
    await expect(repeat.set({ action: 'Repo', minutes: 15 })).rejects.toThrow(/repo/);
    await repeat.set({ action: 'Repo', minutes: 15, repo: 'D:\\api' });
    expect(repeat.state().repeat?.repo).toBe('D:\\api');
  });

  it('stops, and is gone from the settings', async () => {
    await repeat.set({ action: 'needs-me', minutes: 15 });
    const state = await repeat.stop();
    expect(state.repeat).toBeNull();
    expect(settings.assistant?.repeat).toBeUndefined();
  });
});

describe('firing', () => {
  it('types the prompt, the minutes, and the cursor to read from, when due and something changed', async () => {
    await repeat.set({ action: 'needs-me', minutes: 15 });
    work('a', 'done');
    await repeat.tick();
    expect(typed).toHaveLength(1);
    expect(typed[0]).toMatch(/^What needs me right now\?/);
    expect(typed[0]).toMatch(
      /Repeating every 15 minutes\. What changed since the last check: changes_since with cursor \d+\.\)$/,
    );
    expect(repeat.state().lastAt).toBe(now);
    expect(repeat.state().nextAt).toBe(now + 15 * MIN);
    expect(log.at(-1)?.text).toMatch(/Typed "What needs me\?"/);
  });

  it('fills {repo} from the repeat', async () => {
    settings = { assistant: { quickActions: [{ name: 'Repo', prompt: 'Look at {repo} now.' }] } };
    await repeat.set({ action: 'Repo', minutes: 15, repo: 'D:\\api' });
    await repeat.tick();
    expect(typed[0]).toMatch(/^Look at D:\\api now\./);
  });

  it('never fires twice for one due time, and waits its minutes before the next', async () => {
    await repeat.set({ action: 'needs-me', minutes: 15 });
    work('a', 'done');
    await repeat.tick();
    assistant('working');
    now += MIN;
    assistant('done');
    work('a', 'working');
    work('a', 'done');
    await repeat.tick();
    expect(typed).toHaveLength(1);
    now += 14 * MIN;
    await repeat.tick();
    expect(typed).toHaveLength(2);
  });

  it('waits while the Assistant is busy, asking, or being typed to, and fires once it is free', async () => {
    await repeat.set({ action: 'needs-me', minutes: 15 });
    work('a', 'done');
    for (const block of [
      () => assistant('working'),
      () => assistant('needs-you'),
      () => {
        asks = 1;
      },
      () => {
        drafting = true;
      },
    ]) {
      block();
      await repeat.tick();
      expect(typed).toHaveLength(0);
      assistant('idle');
      asks = 0;
      drafting = false;
    }
    await repeat.tick();
    expect(typed).toHaveLength(1);
  });

  it('costs nothing when nothing changed and every idle flight is decided', async () => {
    await repeat.set({ action: 'needs-me', minutes: 15 });
    await repeat.tick();
    expect(typed).toHaveLength(0);
    // A flight finishes; the check asks, and the user says leave it.
    work('a', 'done');
    await repeat.tick();
    expect(typed).toHaveLength(1);
    now += 1000;
    assistant('working');
    journal.followUp(['a'], 'leave');
    now += 1000;
    assistant('done');
    now += 15 * MIN;
    await repeat.tick();
    expect(typed).toHaveLength(1);
    // An action that is not a check fires on its time.
    await repeat.set({ action: 'today', minutes: 15 });
    await repeat.tick();
    expect(typed).toHaveLength(2);
  });

  it('fires once for a hundred flights going idle at once', async () => {
    flights = [
      flight('me', 'idle', { role: 'assistant' }),
      ...Array.from({ length: 100 }, (_, i) => flight(`f${i}`, 'working')),
    ];
    look();
    await repeat.set({ action: 'needs-me', minutes: 10 });
    flights = flights.map((f) => (f.role ? f : { ...f, status: 'done' as const }));
    look();
    await repeat.tick();
    await repeat.tick();
    expect(typed).toHaveLength(1);
  });

  it('pauses while the Assistant is off or stopped, and says why', async () => {
    await repeat.set({ action: 'needs-me', minutes: 15 });
    work('a', 'done');
    settings = { ...settings, assistant: { ...settings.assistant, enabled: false } };
    await repeat.tick();
    expect(typed).toHaveLength(0);
    expect(repeat.state().paused).toMatch(/off/);
    settings = { ...settings, assistant: { ...settings.assistant, enabled: true } };
    assistant('exited', { exit: { exitCode: 0 } });
    await repeat.tick();
    expect(repeat.state().paused).toMatch(/stopped/);
    assistant('idle', { exit: null });
    await repeat.tick();
    expect(typed).toHaveLength(1);
  });

  it('stops for an action that was hidden or removed, and says why', async () => {
    await repeat.set({ action: 'needs-me', minutes: 15 });
    work('a', 'done');
    settings = {
      ...settings,
      assistant: { ...settings.assistant, hiddenQuickActions: ['needs-me'] },
    };
    await repeat.tick();
    expect(typed).toHaveLength(0);
    expect(repeat.state().paused).toMatch(/hidden or removed/);
  });
});

describe('a turn the repeat started', () => {
  it('runs at Limited until it ends, questions answered in it included', async () => {
    await repeat.set({ action: 'needs-me', minutes: 15 });
    work('a', 'done');
    expect(repeat.inRepeatTurn()).toBe(false);
    await repeat.tick();
    expect(repeat.inRepeatTurn()).toBe(true);
    now += 1000;
    assistant('working');
    expect(repeat.inRepeatTurn()).toBe(true);
    now += 1000;
    assistant('needs-you');
    expect(repeat.inRepeatTurn()).toBe(true);
    now += 1000;
    assistant('working');
    now += 1000;
    assistant('done');
    expect(repeat.inRepeatTurn()).toBe(false);
  });

  it('ends if the Assistant never took the prompt', async () => {
    await repeat.set({ action: 'needs-me', minutes: 15 });
    work('a', 'done');
    await repeat.tick();
    now += 3 * MIN;
    expect(repeat.inRepeatTurn()).toBe(false);
  });

  it('pauses the repeat when it ends on an error, and resumes after a turn that does not', async () => {
    await repeat.set({ action: 'needs-me', minutes: 15 });
    work('a', 'done');
    await repeat.tick();
    now += 1000;
    assistant('working');
    now += 1000;
    assistant('done', { turnError: 'Usage limit reached' });
    expect(repeat.state().paused).toMatch(/Usage limit reached/);
    now += 15 * MIN;
    work('a', 'working');
    work('a', 'done');
    await repeat.tick();
    expect(typed).toHaveLength(1);
    // The user's own turn, without an error, lifts it.
    assistant('working', { turnError: undefined });
    now += 1000;
    assistant('done', { turnError: undefined });
    expect(repeat.state().paused).toBeNull();
    await repeat.tick();
    expect(typed).toHaveLength(2);
  });

  it('can be resumed by the user', async () => {
    await repeat.set({ action: 'needs-me', minutes: 15 });
    work('a', 'done');
    await repeat.tick();
    now += 1000;
    assistant('done', { turnError: 'Outage' });
    expect(repeat.resume().paused).toBeNull();
  });
});

describe('after a restart', () => {
  it('waits for the user to keep it, and never fires before', async () => {
    settings = { assistant: { repeat: { action: 'needs-me', minutes: 15 } } };
    repeat = service();
    await repeat.load();
    expect(repeat.state()).toMatchObject({
      repeat: null,
      pending: { action: 'needs-me', minutes: 15 },
    });
    work('a', 'done');
    await repeat.tick();
    expect(typed).toHaveLength(0);
    await repeat.confirm(true);
    expect(repeat.state().pending).toBeNull();
    await repeat.tick();
    expect(typed).toHaveLength(1);
  });

  it('stops for good when the user says stop', async () => {
    settings = { assistant: { repeat: { action: 'needs-me', minutes: 15 } } };
    repeat = service();
    await repeat.load();
    await repeat.confirm(false);
    expect(repeat.state()).toMatchObject({ repeat: null, pending: null });
    expect(settings.assistant?.repeat).toBeUndefined();
  });

  it('gives a settings save the repeat it holds, never the one sent', async () => {
    await repeat.set({ action: 'needs-me', minutes: 15 });
    expect(repeat.saved()).toEqual({ action: 'needs-me', minutes: 15 });
    await repeat.stop();
    expect(repeat.saved()).toBeUndefined();
  });
});
