import { describe, expect, it } from 'vitest';
import { quickActionByKey, repeatRefusal } from './assistant.js';
import { AssistantRepeat, Settings } from './hotkeys.js';
import {
  CreateFlightRequest,
  FlightRecord,
  issueFromBranch,
  RepeatState,
  ServerMessage,
} from './protocol.js';

describe("a flight's issue", () => {
  it('is read from an issue branch, as Launch names them', () => {
    expect(issueFromBranch('issue-12')).toBe(12);
    expect(issueFromBranch('feat/issue-3')).toBe(3);
    expect(issueFromBranch('issue-x')).toBeNull();
    expect(issueFromBranch('my-issue-4-fix')).toBeNull();
    expect(issueFromBranch('issue-0')).toBeNull();
    expect(issueFromBranch(undefined)).toBeNull();
  });

  it('is a positive number on a start and a saved flight', () => {
    expect(CreateFlightRequest.safeParse({ cwd: 'C:\\a', issue: 5 }).success).toBe(true);
    expect(CreateFlightRequest.safeParse({ cwd: 'C:\\a', issue: 0 }).success).toBe(false);
    expect(CreateFlightRequest.safeParse({ cwd: 'C:\\a', issue: 1.5 }).success).toBe(false);
    const record = {
      id: 'f1',
      cwd: 'C:\\a',
      args: [],
      sessionId: 'deadbeef-0000-4000-8000-000000000001',
      savedAt: 1,
      issue: 9,
    };
    expect(FlightRecord.parse(record).issue).toBe(9);
  });
});

describe('a repeating quick action', () => {
  it('repeats every 10 to 1440 minutes, with a repo when it needs one', () => {
    expect(AssistantRepeat.safeParse({ action: 'whats-next', minutes: 15 }).success).toBe(true);
    expect(
      AssistantRepeat.safeParse({ action: 'issues-next', minutes: 30, repo: 'D:\\api' }).success,
    ).toBe(true);
    for (const bad of [
      { action: 'whats-next', minutes: 9 },
      { action: 'whats-next', minutes: 1441 },
      { action: 'whats-next', minutes: 15.5 },
      { action: '', minutes: 15 },
      { action: 'issues-next', minutes: 15, repo: 'relative\\api' },
    ]) {
      expect([bad, AssistantRepeat.safeParse(bad).success]).toEqual([bad, false]);
    }
    expect(
      Settings.safeParse({ assistant: { repeat: { action: 'whats-next', minutes: 15 } } }).success,
    ).toBe(true);
  });

  it('is pushed to the windows with whether it is paused, waiting on the user, and when next', () => {
    const state = {
      repeat: { action: 'whats-next', minutes: 15 },
      pending: null,
      paused: 'usage limit',
      nextAt: 2,
      lastAt: 1,
    };
    expect(RepeatState.parse(state)).toEqual(state);
    expect(ServerMessage.safeParse({ type: 'assistant-repeat', state }).success).toBe(true);
  });

  it('cannot be a {flight} action, one the user finishes, or a {repo} one without a repo', () => {
    const plain = { id: 'whats-next', name: "What's next?", prompt: 'Check.' };
    const repo = { id: 'issues-next', name: 'Next issue', prompt: 'In {repo}, work one.' };
    expect(repeatRefusal(plain, undefined)).toBeNull();
    expect(repeatRefusal(repo, 'D:\\api')).toBeNull();
    expect(repeatRefusal(repo, undefined)).toMatch(/repo/);
    expect(repeatRefusal({ name: 'x', prompt: 'Look at {flight}' }, 'D:\\api')).toMatch(/flight/);
    expect(repeatRefusal({ name: 'x', prompt: 'Plan a mission for ...' }, undefined)).toMatch(
      /finish/,
    );
  });

  it('finds its action by a built-in id or the name of one of the user own, never a hidden one', () => {
    const settings: Settings = {
      assistant: {
        quickActions: [{ name: 'Standup', prompt: 'Write it.', group: 'Yours' }],
        hiddenQuickActions: ['tidy'],
      },
    };
    expect(quickActionByKey(settings, 'needs-me')?.name).toBe('What needs me?');
    expect(quickActionByKey(settings, 'Standup')?.prompt).toBe('Write it.');
    expect(quickActionByKey(settings, 'tidy')).toBeNull();
    expect(quickActionByKey(settings, 'nothing')).toBeNull();
  });
});
