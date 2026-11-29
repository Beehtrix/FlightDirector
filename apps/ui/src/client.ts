import {
  type ClientMessage,
  type FlightId,
  type FlightInfo,
  parseMessage,
  ServerMessage,
} from '@fd/shared';

/** The part of a browser WebSocket the client uses, so tests can pass a fake. */
export interface SocketLike {
  readyState: number;
  send(data: string): void;
  close(): void;
  onopen: ((event: Event) => void) | null;
  onmessage: ((event: MessageEvent) => void) | null;
}

export type TileMessage = Exclude<
  Extract<ServerMessage, { flightId: FlightId }>,
  { type: 'git-changed' }
>;
type TileHandler = (msg: TileMessage) => void;

const OPEN = 1;

/**
 * One WebSocket per window, shared by every tile. Messages carry a flightId, so each is routed to
 * the tile attached to that flight. A flight is shown in at most one tile, so a new attach for a
 * flight replaces the previous handler.
 */
export class DaemonClient {
  readonly #socket: SocketLike;
  readonly #tiles = new Map<FlightId, { handler: TileHandler; cols: number; rows: number }>();

  constructor(
    socket: SocketLike,
    onFlights: (flights: FlightInfo[]) => void,
    onGitChanged: (flightId: FlightId) => void = () => {},
  ) {
    this.#socket = socket;
    socket.onopen = () => {
      this.#send({ type: 'subscribe-flights' });
      for (const [flightId, { cols, rows }] of this.#tiles) this.#sendAttach(flightId, cols, rows);
    };
    socket.onmessage = (event) => {
      const msg = parseMessage(ServerMessage, String(event.data));
      if (!msg) return;
      if (msg.type === 'flights') onFlights(msg.flights);
      else if (msg.type === 'git-changed') onGitChanged(msg.flightId);
      else if (msg.type === 'error') console.error('daemon:', msg.message);
      else this.#tiles.get(msg.flightId)?.handler(msg);
    };
  }

  /**
   * Attach a tile to a flight at its current size; it receives a snapshot, then live output.
   * Returns a function that detaches this tile.
   */
  attach(flightId: FlightId, cols: number, rows: number, handler: TileHandler): () => void {
    this.#tiles.set(flightId, { handler, cols, rows });
    this.#sendAttach(flightId, cols, rows);
    return () => {
      if (this.#tiles.get(flightId)?.handler !== handler) return;
      this.#tiles.delete(flightId);
      this.#send({ type: 'detach', flightId });
    };
  }

  input(flightId: FlightId, data: string): void {
    this.#send({ type: 'input', flightId, data });
  }

  resize(flightId: FlightId, cols: number, rows: number): void {
    const tile = this.#tiles.get(flightId);
    if (tile) Object.assign(tile, { cols, rows });
    this.#send({ type: 'resize', flightId, cols, rows });
  }

  setMuted(flightId: FlightId, muted: boolean): void {
    this.#send({ type: 'set-muted', flightId, muted });
  }

  /** The user is looking at this flight, so a done flight becomes idle. */
  seen(flightId: FlightId): void {
    this.#send({ type: 'seen', flightId });
  }

  close(): void {
    this.#socket.close();
  }

  #sendAttach(flightId: FlightId, cols: number, rows: number): void {
    // Size first, so the snapshot is serialized at this tile's size.
    this.#send({ type: 'resize', flightId, cols, rows });
    this.#send({ type: 'attach', flightId });
  }

  #send(msg: ClientMessage): void {
    if (this.#socket.readyState === OPEN) this.#socket.send(JSON.stringify(msg));
  }
}
