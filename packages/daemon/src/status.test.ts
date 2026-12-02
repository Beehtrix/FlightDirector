import type { FlightStatus } from '@fd/shared';
import { describe, expect, it } from 'vitest';
import { nextStatus, type StatusEvent } from './status.js';

const hook = (hook_event_name: string, extra: Record<string, unknown> = {}): StatusEvent => ({
  type: 'hook',
  payload: { hook_event_name, ...extra },
});
const permission = hook('Notification', { notification_type: 'permission_prompt' });

describe('nextStatus', () => {
  it('runs a normal turn: start, prompt, finish, seen', () => {
    let s: FlightStatus = 'starting';
    s = nextStatus(s, hook('SessionStart', { source: 'startup' }));
    expect(s).toBe('idle');
    s = nextStatus(s, hook('UserPromptSubmit'));
    expect(s).toBe('working');
    s = nextStatus(s, hook('Stop'));
    expect(s).toBe('done');
    s = nextStatus(s, { type: 'seen' });
    expect(s).toBe('idle');
  });

  it('goes to needs-you on a permission prompt and back to working on the next tool event', () => {
    expect(nextStatus('working', permission)).toBe('needs-you');
    expect(nextStatus('needs-you', hook('PreToolUse'))).toBe('working');
    expect(nextStatus('needs-you', hook('PostToolUse'))).toBe('working');
    expect(nextStatus('needs-you', hook('Stop'))).toBe('done');
  });

  it('goes to needs-you when Claude asks a question or an MCP server asks for input', () => {
    const ask = hook('PreToolUse', { tool_name: 'AskUserQuestion' });
    expect(nextStatus('working', ask)).toBe('needs-you');
    expect(nextStatus('needs-you', ask)).toBe('needs-you');
    // The answer arrives as the tool's result.
    expect(nextStatus('needs-you', hook('PostToolUse', { tool_name: 'AskUserQuestion' }))).toBe(
      'working',
    );
    const form = hook('Notification', { notification_type: 'elicitation_dialog' });
    expect(nextStatus('working', form)).toBe('needs-you');
  });

  it('ignores tool events outside needs-you', () => {
    expect(nextStatus('working', hook('PreToolUse'))).toBe('working');
    expect(nextStatus('done', hook('PostToolUse'))).toBe('done');
  });

  it('ends a turn on the idle reminder, which is all an Esc interrupt leaves behind', () => {
    const idlePing = hook('Notification', { notification_type: 'idle_prompt' });
    expect(nextStatus('working', idlePing)).toBe('done');
    expect(nextStatus('needs-you', idlePing)).toBe('done');
    expect(nextStatus('done', idlePing)).toBe('done');
    expect(nextStatus('idle', idlePing)).toBe('idle');
    expect(nextStatus('starting', idlePing)).toBe('starting');
  });

  it('ignores other notification types', () => {
    expect(nextStatus('working', hook('Notification'))).toBe('working');
    expect(nextStatus('working', hook('Notification', { notification_type: 'auth_success' }))).toBe(
      'working',
    );
  });

  it('only lets SessionStart end starting, since /clear and compaction also fire it', () => {
    expect(nextStatus('working', hook('SessionStart', { source: 'compact' }))).toBe('working');
    expect(nextStatus('done', hook('SessionStart', { source: 'clear' }))).toBe('done');
  });

  it('marks only done flights as seen', () => {
    expect(nextStatus('needs-you', { type: 'seen' })).toBe('needs-you');
    expect(nextStatus('working', { type: 'seen' })).toBe('working');
  });

  it('maps the PTY exit code, and nothing moves an exited flight', () => {
    expect(nextStatus('working', { type: 'exit', exitCode: 0 })).toBe('exited');
    expect(nextStatus('needs-you', { type: 'exit', exitCode: 1 })).toBe('error');
    expect(nextStatus('exited', hook('UserPromptSubmit'))).toBe('exited');
    expect(nextStatus('error', { type: 'seen' })).toBe('error');
    expect(nextStatus('exited', { type: 'exit', exitCode: 1 })).toBe('exited');
  });

  it('ignores unknown events', () => {
    expect(nextStatus('working', hook('SomeFutureEvent'))).toBe('working');
    expect(nextStatus('idle', hook('SessionEnd'))).toBe('idle');
  });
});

describe('every status against every event', () => {
  // docs/SPEC.md, Status model, as one table: what each event makes of each live status. A row
  // names only the statuses it changes; the rest stay as they are.
  const live: FlightStatus[] = ['starting', 'idle', 'working', 'needs-you', 'done'];
  const all = (to: FlightStatus) => Object.fromEntries(live.map((s) => [s, to]));
  const rows: [string, StatusEvent, Partial<Record<FlightStatus, FlightStatus>>][] = [
    ['SessionStart', hook('SessionStart'), { starting: 'idle' }],
    ['UserPromptSubmit', hook('UserPromptSubmit'), all('working')],
    ['a permission prompt', permission, all('needs-you')],
    [
      'an MCP form',
      hook('Notification', { notification_type: 'elicitation_dialog' }),
      all('needs-you'),
    ],
    [
      'the idle reminder',
      hook('Notification', { notification_type: 'idle_prompt' }),
      { working: 'done', 'needs-you': 'done' },
    ],
    ['another notification', hook('Notification', { notification_type: 'auth_success' }), {}],
    ['a question', hook('PreToolUse', { tool_name: 'AskUserQuestion' }), all('needs-you')],
    ['PreToolUse', hook('PreToolUse', { tool_name: 'Bash' }), { 'needs-you': 'working' }],
    ['PostToolUse', hook('PostToolUse', { tool_name: 'Bash' }), { 'needs-you': 'working' }],
    ['Stop', hook('Stop'), all('done')],
    ['SessionEnd', hook('SessionEnd'), {}],
    ['PermissionRequest', hook('PermissionRequest'), {}],
    ['seen', { type: 'seen' }, { done: 'idle' }],
    ['a clean exit', { type: 'exit', exitCode: 0 }, all('exited')],
    ['a crash', { type: 'exit', exitCode: 3 }, all('error')],
    ['an exit after Stop', { type: 'exit', exitCode: 3, stopped: true }, all('exited')],
  ];

  it.each(rows)('%s', (_, event, changes) => {
    for (const from of live)
      expect([from, nextStatus(from, event)]).toEqual([from, changes[from] ?? from]);
    // Nothing moves a flight that has ended.
    expect(nextStatus('exited', event)).toBe('exited');
    expect(nextStatus('error', event)).toBe('error');
  });
});

describe('stopped flights', () => {
  it('end as exited, not error, whatever the exit code', () => {
    expect(nextStatus('working', { type: 'exit', exitCode: 1, stopped: true })).toBe('exited');
    expect(nextStatus('working', { type: 'exit', exitCode: 1 })).toBe('error');
  });
});
