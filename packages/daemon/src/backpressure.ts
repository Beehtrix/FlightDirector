import type { ServerMessage } from '@fd/shared';

/** The part of a WebSocket the output gate needs, so a test can pass a fake. */
export interface GatedSocket {
  readonly readyState: number;
  readonly OPEN: number;
  /** Bytes queued for the client and not yet written to the network. */
  readonly bufferedAmount: number;
  send(data: string): void;
}

export interface OutputGateOptions {
  /** Terminal output is skipped while more than this many bytes are queued. */
  cap?: number;
  /** A skipped flight gets its snapshot once the queue is down to this many bytes. */
  resume?: number;
  /** How often a socket that is behind is looked at again, in ms. */
  pollMs?: number;
}

// A client that reads keeps the queue near empty; megabytes queued means it has stopped reading
// (a frozen window, a stalled pipe) while its flights keep printing.
const CAP = 4 * 1024 * 1024;
const RESUME = 1024 * 1024;
const POLL_MS = 250;

/**
 * Sends to one client without letting terminal output pile up in memory when the client is not
 * reading. While more than `cap` bytes are queued, a flight's output is skipped; once the queue
 * has drained, `resync` is called for each skipped flight, to send a snapshot that replaces what
 * was missed. Every other message is always sent: they are small, and the board needs them.
 */
export function outputGate(
  socket: GatedSocket,
  resync: (flightId: string) => void,
  { cap = CAP, resume = RESUME, pollMs = POLL_MS }: OutputGateOptions = {},
): {
  send(msg: ServerMessage): void;
  /** The client detached from this flight: it is owed no snapshot. */
  forget(flightId: string): void;
  /** The socket closed. */
  dispose(): void;
} {
  // Flights whose output was skipped, waiting for a snapshot.
  const behind = new Set<string>();
  let timer: NodeJS.Timeout | null = null;
  const stop = () => {
    if (timer) clearInterval(timer);
    timer = null;
  };
  const check = () => {
    if (socket.readyState !== socket.OPEN) {
      behind.clear();
    } else if (socket.bufferedAmount <= resume) {
      const ids = [...behind];
      behind.clear();
      for (const id of ids) {
        try {
          resync(id);
        } catch {
          // The flight was closed meanwhile: nothing to catch up on.
        }
      }
    }
    if (behind.size === 0) stop();
  };
  return {
    send(msg) {
      if (socket.readyState !== socket.OPEN) return;
      if (msg.type === 'output') {
        if (behind.has(msg.flightId)) return;
        if (socket.bufferedAmount > cap) {
          behind.add(msg.flightId);
          if (!timer) {
            timer = setInterval(check, pollMs);
            timer.unref();
          }
          return;
        }
      } else if (msg.type === 'snapshot') {
        // A snapshot holds everything printed so far, skipped output included.
        behind.delete(msg.flightId);
      }
      socket.send(JSON.stringify(msg));
    },
    forget(flightId) {
      behind.delete(flightId);
      if (behind.size === 0) stop();
    },
    dispose() {
      behind.clear();
      stop();
    },
  };
}
