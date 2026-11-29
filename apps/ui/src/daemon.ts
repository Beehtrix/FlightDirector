import {
  type ClientMessage,
  DaemonConnection,
  ErrorResponse,
  FlightInfo,
  FlightList,
} from '@fd/shared';

export async function getConnection(): Promise<DaemonConnection> {
  return DaemonConnection.parse(await window.fd.getConnection());
}

async function request(conn: DaemonConnection, method: string, body?: unknown): Promise<unknown> {
  const res = await fetch(`http://127.0.0.1:${conn.port}/flights`, {
    method,
    headers: { Authorization: `Bearer ${conn.token}`, 'Content-Type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const json: unknown = await res.json();
  if (!res.ok) throw new Error(ErrorResponse.safeParse(json).data?.error ?? `HTTP ${res.status}`);
  return json;
}

/**
 * One live flight per dev folder: reuse the ones the daemon already has (so a reload
 * reattaches), create the rest. Returns them in dev folder order.
 */
export async function ensureDevFlights(conn: DaemonConnection): Promise<FlightInfo[]> {
  const flights = FlightList.parse(await request(conn, 'GET'));
  return Promise.all(
    conn.devCwds.map(async (cwd) => {
      const live = flights.find((f) => f.exit === null && f.cwd === cwd);
      return live ?? FlightInfo.parse(await request(conn, 'POST', { cwd }));
    }),
  );
}

export function openSocket(conn: DaemonConnection): WebSocket {
  return new WebSocket(`ws://127.0.0.1:${conn.port}/ws?token=${encodeURIComponent(conn.token)}`);
}

export function send(ws: WebSocket, msg: ClientMessage): void {
  if (ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify(msg));
}
