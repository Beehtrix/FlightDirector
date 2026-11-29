import { randomUUID } from 'node:crypto';
import { statSync } from 'node:fs';
import path from 'node:path';
import type { FlightExit, FlightInfo, ServerMessage } from '@fd/shared';
import serializeAddon from '@xterm/addon-serialize';
import headless from '@xterm/headless';
import type { IPty } from 'node-pty';

const { Terminal } = headless;
const { SerializeAddon } = serializeAddon;

export type PtyLike = Pick<IPty, 'pid' | 'onData' | 'onExit' | 'write' | 'resize' | 'kill'>;
export type SpawnPty = (cwd: string, args: string[], cols: number, rows: number) => PtyLike;

export interface Subscriber {
  send(msg: ServerMessage): void;
}

export class FlightError extends Error {}

interface Flight {
  info: FlightInfo;
  pty: PtyLike;
  term: InstanceType<typeof Terminal>;
  serializer: InstanceType<typeof SerializeAddon>;
  subscribers: Set<Subscriber>;
}

const DEFAULT_COLS = 120;
const DEFAULT_ROWS = 30;
const SCROLLBACK = 5000;

export class FlightRegistry {
  readonly #flights = new Map<string, Flight>();
  readonly #listSubscribers = new Set<Subscriber>();
  readonly #spawn: SpawnPty;
  readonly #isDirectory: (p: string) => boolean;

  constructor(spawn: SpawnPty, isDirectory: (p: string) => boolean = defaultIsDirectory) {
    this.#spawn = spawn;
    this.#isDirectory = isDirectory;
  }

  create(cwd: string, args: string[] = []): FlightInfo {
    if (!path.isAbsolute(cwd)) throw new FlightError(`cwd must be an absolute path: ${cwd}`);
    if (!this.#isDirectory(cwd)) throw new FlightError(`cwd is not a directory: ${cwd}`);

    const id = randomUUID();
    const pty = this.#spawn(cwd, args, DEFAULT_COLS, DEFAULT_ROWS);
    const term = new Terminal({
      cols: DEFAULT_COLS,
      rows: DEFAULT_ROWS,
      scrollback: SCROLLBACK,
      allowProposedApi: true,
    });
    const serializer = new SerializeAddon();
    term.loadAddon(serializer);

    const flight: Flight = {
      info: { id, cwd, args, pid: pty.pid, exit: null },
      pty,
      term,
      serializer,
      subscribers: new Set(),
    };
    this.#flights.set(id, flight);

    // Broadcast each chunk only after the headless terminal has parsed it. Then, at any
    // synchronous point, the serialized snapshot holds exactly the chunks already broadcast,
    // so a newly attached subscriber neither misses nor repeats output.
    pty.onData((data) => {
      term.write(data, () => broadcast(flight, { type: 'output', flightId: id, data }));
    });
    pty.onExit(({ exitCode, signal }) => {
      const exit: FlightExit = signal ? { exitCode, signal } : { exitCode };
      term.write('', () => {
        flight.info.exit = exit;
        broadcast(flight, { type: 'exited', flightId: id, exit });
        this.#pushList();
      });
    });

    this.#pushList();
    return { ...flight.info };
  }

  list(): FlightInfo[] {
    return [...this.#flights.values()].map((f) => ({ ...f.info }));
  }

  attach(flightId: string, sub: Subscriber): void {
    const flight = this.#get(flightId);
    sub.send({
      type: 'snapshot',
      flightId,
      data: flight.serializer.serialize(),
      cols: flight.term.cols,
      rows: flight.term.rows,
    });
    flight.subscribers.add(sub);
    if (flight.info.exit) sub.send({ type: 'exited', flightId, exit: flight.info.exit });
  }

  detach(flightId: string, sub: Subscriber): void {
    this.#flights.get(flightId)?.subscribers.delete(sub);
  }

  subscribeFlights(sub: Subscriber): void {
    this.#listSubscribers.add(sub);
    sub.send({ type: 'flights', flights: this.list() });
  }

  detachAll(sub: Subscriber): void {
    this.#listSubscribers.delete(sub);
    for (const flight of this.#flights.values()) flight.subscribers.delete(sub);
  }

  input(flightId: string, data: string): void {
    const flight = this.#get(flightId);
    if (!flight.info.exit) flight.pty.write(data);
  }

  resize(flightId: string, cols: number, rows: number): void {
    const flight = this.#get(flightId);
    if (flight.info.exit) return;
    flight.pty.resize(cols, rows);
    flight.term.resize(cols, rows);
  }

  shutdown(): void {
    for (const flight of this.#flights.values()) {
      if (!flight.info.exit) flight.pty.kill();
      flight.term.dispose();
    }
  }

  #pushList(): void {
    const msg: ServerMessage = { type: 'flights', flights: this.list() };
    for (const sub of this.#listSubscribers) sub.send(msg);
  }

  #get(flightId: string): Flight {
    const flight = this.#flights.get(flightId);
    if (!flight) throw new FlightError(`unknown flight: ${flightId}`);
    return flight;
  }
}

function broadcast(flight: Flight, msg: ServerMessage): void {
  for (const sub of flight.subscribers) sub.send(msg);
}

function defaultIsDirectory(p: string): boolean {
  try {
    return statSync(p).isDirectory();
  } catch {
    return false;
  }
}
