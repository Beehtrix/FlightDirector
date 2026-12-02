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

/** Notifications that mean Claude is waiting on the user: a permission prompt or an MCP form. */
export const BLOCKING_NOTIFICATIONS: readonly string[] = [
  'permission_prompt',
  'elicitation_dialog',
];

/** Sent when Claude's prompt has waited for input for about a minute. */
export const IDLE_NOTIFICATION = 'idle_prompt';

/** The tool Claude uses to ask the user a question; it waits for the answer. */
export const ASK_TOOL = 'AskUserQuestion';

function fromHook(current: FlightStatus, payload: HookPayload): FlightStatus {
  switch (payload.hook_event_name) {
    case 'SessionStart':
      // Also fires on /clear, resume, and auto-compaction, which can happen mid-run.
      return current === 'starting' ? 'idle' : current;
    case 'UserPromptSubmit':
      return 'working';
    case 'Notification':
      // Claude's prompt has waited about a minute for input. A turn the user interrupted with Esc
      // (or a permission prompt declined with Esc) sends no Stop, so this is what ends it.
      if (payload.notification_type === IDLE_NOTIFICATION) {
        return current === 'working' || current === 'needs-you' ? 'done' : current;
      }
      return BLOCKING_NOTIFICATIONS.includes(payload.notification_type ?? '')
        ? 'needs-you'
        : current;
    case 'PreToolUse':
      // Asking a question blocks until the user answers it.
      if (payload.tool_name === ASK_TOOL) return 'needs-you';
      return current === 'needs-you' ? 'working' : current;
    case 'PostToolUse':
      // A tool event after a prompt or question means it was answered.
      return current === 'needs-you' ? 'working' : current;
    case 'Stop':
      return 'done';
    default:
      return current;
  }
}
