import type { FlightInfo, FlightStatus, HookPayload } from '@fd/shared';

/** What a flight is doing, for the list view: its running turn, the tool in it, and its turns. */
export type Activity = Pick<FlightInfo, 'turnSince' | 'tool' | 'turns'>;

/** A turn runs while Claude works on a prompt, a wait for the user included. */
const turnRuns = (status: FlightStatus): boolean => status === 'working' || status === 'needs-you';

/** An activity with no running turn: only the count of turns stays. */
export function turnEnded(activity: Activity): Activity {
  return activity.turns === undefined ? {} : { turns: activity.turns };
}

/**
 * A flight's activity after a hook event (docs/SPEC.md, Status model). Pure. `status` is the
 * flight's status once the reducer has counted this event: a prompt Claude took starts a turn,
 * a tool call in it names the tool, and whatever ends the turn (Stop, an idle prompt) clears both.
 * It only reads status, and never sets it.
 */
export function nextActivity(
  prev: Activity,
  payload: HookPayload,
  status: FlightStatus,
  now: number,
): Activity {
  if (payload.hook_event_name === 'UserPromptSubmit') {
    return { turnSince: now, turns: (prev.turns ?? 0) + 1 };
  }
  if (!turnRuns(status)) return turnEnded(prev);
  if (payload.hook_event_name === 'PreToolUse' && payload.tool_name) {
    return { ...prev, tool: payload.tool_name };
  }
  return prev;
}
