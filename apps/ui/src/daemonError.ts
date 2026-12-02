// The daemon carries on after an uncaught exception or an unhandled rejection and tells the board
// in an `error` message (packages/daemon/src/stray-errors.ts). The same message type also answers
// one window's own bad request ("invalid message", a flight that is gone), which is not news for
// the board, so only the stray kind becomes a notice. It is known by the text the daemon writes.

/** How strayErrorNotice in the daemon starts and ends its message, around the error's own text. */
const STRAY_HEAD = 'The daemon hit an unexpected error and carried on: ';
const STRAY_TAIL = ' (details in daemon.log)';
/** The most of an error's own text the notice shows. */
const REASON_MAX = 200;

/**
 * What the board's own client reports when the daemon sent a flight list that fails the schema.
 * The list is dropped, and a list that no longer updates looks like a working one, so this is
 * worded as a stray error and becomes the same notice.
 */
export const DROPPED_LIST_ERROR = `${STRAY_HEAD}it sent a flight list the board could not read, so the flights shown may be out of date${STRAY_TAIL}`;

/** Stray daemon errors since the notice was last dismissed. */
export interface DaemonError {
  /** The latest error's own text, shortened. */
  reason: string;
  /** How many there have been. */
  count: number;
}

/**
 * The error's own text if `message` tells of a stray daemon error, shortened to fit a notice.
 * Null for any other `error` message.
 */
export function strayErrorReason(message: string): string | null {
  if (!message.startsWith(STRAY_HEAD)) return null;
  const end = message.endsWith(STRAY_TAIL) ? message.length - STRAY_TAIL.length : message.length;
  const reason = message.slice(STRAY_HEAD.length, end).trim() || 'no message';
  return reason.length > REASON_MAX ? `${reason.slice(0, REASON_MAX)}...` : reason;
}

/**
 * What the board holds after an `error` message from the daemon: a stray error is counted and its
 * text kept as the latest; any other message leaves `current` as it is.
 */
export function withDaemonError(current: DaemonError | null, message: string): DaemonError | null {
  const reason = strayErrorReason(message);
  if (reason === null) return current;
  return { reason, count: (current?.count ?? 0) + 1 };
}

/** The notice's main line. */
export function daemonErrorNotice(error: DaemonError): string {
  const hit = error.count === 1 ? 'an error' : `${error.count} errors`;
  return `The daemon hit ${hit} and kept running. Details are in daemon.log (Settings, Open logs folder).`;
}
