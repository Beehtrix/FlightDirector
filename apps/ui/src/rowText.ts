// What a flight's row in the flight list says (docs/SPEC.md, Layouts), kept pure so it can be
// tested.
import type { FlightInfo } from '@fd/shared';
import { STATUS_LABEL } from './StatusDot';
import { shortElapsed } from './time';

/** The most of a notice or a last message a row carries; the row cuts it to its width. */
const DETAIL_MAX = 140;

/**
 * A row's status and how long the flight has been in it: "working 4m", "needs you 12m",
 * "stopped 2h", "error 5m (code 1)".
 */
export function rowStatus(
  flight: Pick<FlightInfo, 'status' | 'statusSince' | 'exit' | 'stopped'>,
  now: number,
): string {
  const time = shortElapsed(now - flight.statusSince);
  if (!flight.exit) return `${STATUS_LABEL[flight.status]} ${time}`;
  if (flight.stopped) return `stopped ${time}`;
  return `${STATUS_LABEL[flight.status]} ${time} (code ${flight.exit.exitCode})`;
}

/**
 * What a row says after its status, on one line: for a flight that needs you, the start of what
 * it is asking; for a finished one, the start of Claude's last message. Null otherwise.
 */
export function rowDetail(
  flight: Pick<FlightInfo, 'status' | 'exit' | 'notice' | 'summary'>,
): string | null {
  if (flight.exit) return null;
  const text =
    flight.status === 'needs-you'
      ? flight.notice
      : flight.status === 'done' || flight.status === 'idle'
        ? flight.summary
        : null;
  const line = text?.replace(/\s+/g, ' ').trim().slice(0, DETAIL_MAX);
  return line ? line : null;
}

/** Where a flight is on screen. */
export type Placement = 'shown' | 'tab' | 'hidden' | 'popped';

/** A placement in a word or two (for screen readers) and as its icon's tooltip. */
export const PLACEMENT_TEXT: Record<Placement, { label: string; title: string }> = {
  shown: { label: 'shown', title: 'Shown in a tile' },
  tab: { label: 'in a tab', title: 'In a tile, behind another tab. Click the row to show it.' },
  hidden: {
    label: 'hidden',
    title: 'In no tile. Click the row to show it, or drag it to a tile.',
  },
  popped: { label: 'popped out', title: 'In its own window' },
};
