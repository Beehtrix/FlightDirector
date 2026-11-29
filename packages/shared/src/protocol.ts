import { z } from 'zod';

// Daemon startup: the single JSON line the daemon prints on stdout once it is listening.

export const DaemonReady = z.object({
  type: z.literal('ready'),
  port: z.number().int().min(1).max(65535),
  token: z.string().min(32),
});
export type DaemonReady = z.infer<typeof DaemonReady>;

// What Electron main hands the renderer through preload so it can reach the daemon.
export const DaemonConnection = z.object({
  port: z.number().int().min(1).max(65535),
  token: z.string().min(32),
  devCwd: z.string().min(1),
});
export type DaemonConnection = z.infer<typeof DaemonConnection>;

// HTTP

export const FlightId = z.string().min(1).max(64);
export type FlightId = z.infer<typeof FlightId>;

export const CreateFlightRequest = z.object({
  cwd: z.string().min(1).max(1024),
  args: z.array(z.string().max(4096)).max(64).optional(),
});
export type CreateFlightRequest = z.infer<typeof CreateFlightRequest>;

export const FlightExit = z.object({
  exitCode: z.number().int(),
  signal: z.number().int().optional(),
});
export type FlightExit = z.infer<typeof FlightExit>;

export const FlightInfo = z.object({
  id: FlightId,
  cwd: z.string(),
  args: z.array(z.string()),
  pid: z.number().int(),
  exit: FlightExit.nullable(),
});
export type FlightInfo = z.infer<typeof FlightInfo>;

export const FlightList = z.array(FlightInfo);
export type FlightList = z.infer<typeof FlightList>;

export const ErrorResponse = z.object({ error: z.string() });
export type ErrorResponse = z.infer<typeof ErrorResponse>;

// WebSocket

const Cols = z.number().int().min(1).max(1000);
const Rows = z.number().int().min(1).max(500);

export const ClientMessage = z.discriminatedUnion('type', [
  z.object({ type: z.literal('attach'), flightId: FlightId }),
  z.object({ type: z.literal('detach'), flightId: FlightId }),
  z.object({ type: z.literal('input'), flightId: FlightId, data: z.string().max(65536) }),
  z.object({ type: z.literal('resize'), flightId: FlightId, cols: Cols, rows: Rows }),
]);
export type ClientMessage = z.infer<typeof ClientMessage>;

export const ServerMessage = z.discriminatedUnion('type', [
  z.object({
    type: z.literal('snapshot'),
    flightId: FlightId,
    data: z.string(),
    cols: Cols,
    rows: Rows,
  }),
  z.object({ type: z.literal('output'), flightId: FlightId, data: z.string() }),
  z.object({ type: z.literal('exited'), flightId: FlightId, exit: FlightExit }),
  z.object({ type: z.literal('error'), message: z.string() }),
]);
export type ServerMessage = z.infer<typeof ServerMessage>;

/** Parse a raw WebSocket frame into a validated message, or null if it is not valid JSON or fails the schema. */
export function parseMessage<T>(schema: z.ZodType<T>, raw: string): T | null {
  let json: unknown;
  try {
    json = JSON.parse(raw);
  } catch {
    return null;
  }
  const result = schema.safeParse(json);
  return result.success ? result.data : null;
}
