import type { FlightStatus } from '@fd/shared';

export const STATUS_LABEL: Record<FlightStatus, string> = {
  starting: 'starting',
  working: 'working',
  'needs-you': 'needs you',
  done: 'done',
  idle: 'idle',
  exited: 'exited',
  error: 'error',
};

/** Shown on a flight whose hooks never reached the daemon (FlightInfo.hooksMissing). */
export const HOOKS_MISSING_NOTE = 'No status from Claude: hooks are not reaching FlightDirector';

/** Where to look when hooks are missing: what FlightDirector's hooks need. */
export const HOOKS_MISSING_HELP =
  'Status comes from Claude Code hooks. If Claude is asking whether to trust this folder, answer that first: hooks start once it is trusted. Otherwise check that Git for Windows (for its curl and Git Bash) is installed, and that hooks are not turned off in your Claude settings (disableAllHooks or managed-only hooks).';

/** A colored dot for a flight's status; the label is its accessible name. */
export function StatusDot({ status }: { status: FlightStatus }) {
  return (
    <span
      className={`status-dot status-${status}`}
      role="img"
      aria-label={STATUS_LABEL[status]}
      title={STATUS_LABEL[status]}
    />
  );
}
