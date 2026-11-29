import type { FlightStatus, HookPayload } from '@fd/shared';

export type StatusEvent =
  | { type: 'hook'; payload: HookPayload }
  /** The user focused the flight in the UI. */
  | { type: 'seen' }
  /** The PTY ended; `stopped` when the user stopped the flight, so the kill is not an error. */
  | { type: 'exit'; exitCode: number; stopped?: boolean };

/**
 * The one place flight status changes (see docs/SPEC.md, Status model). Pure: the registry
 * feeds it every hook event, "seen" intent, and PTY exit.
 */
export function nextStatus(current: FlightStatus, event: StatusEvent): FlightStatus {
  if (current === 'exited' || current === 'error') return current;

  switch (event.type) {
    case 'exit':
      return event.exitCode === 0 || event.stopped ? 'exited' : 'error';
    case 'seen':
      return current === 'done' ? 'idle' : current;
    case 'hook':
      return fromHook(current, event.payload);
  }
}

function fromHook(current: FlightStatus, payload: HookPayload): FlightStatus {
  switch (payload.hook_event_name) {
    case 'SessionStart':
      // Also fires on /clear, resume, and auto-compaction, which can happen mid-run.
      return current === 'starting' ? 'idle' : current;
    case 'UserPromptSubmit':
      return 'working';
    case 'Notification':
      return payload.notification_type === 'permission_prompt' ? 'needs-you' : current;
    case 'PreToolUse':
    case 'PostToolUse':
      // A tool event after a permission prompt means the prompt was answered.
      return current === 'needs-you' ? 'working' : current;
    case 'Stop':
      return 'done';
    default:
      return current;
  }
}
