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
