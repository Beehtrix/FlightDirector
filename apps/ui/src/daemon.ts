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
 * M0 shows one flight: reuse the first live flight the daemon already has (so a reload
 * reattaches), otherwise create one in the dev cwd.
 */
export async function ensureFlight(conn: DaemonConnection): Promise<FlightInfo> {
  const flights = FlightList.parse(await request(conn, 'GET'));
  const live = flights.find((f) => f.exit === null);
  if (live) return live;
  return FlightInfo.parse(await request(conn, 'POST', { cwd: conn.devCwd }));
}

export function openSocket(conn: DaemonConnection): WebSocket {
  return new WebSocket(`ws://127.0.0.1:${conn.port}/ws?token=${encodeURIComponent(conn.token)}`);
}

export function send(ws: WebSocket, msg: ClientMessage): void {
  if (ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify(msg));
}
