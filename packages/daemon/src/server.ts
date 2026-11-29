import http from 'node:http';
import { ClientMessage, CreateFlightRequest, parseMessage, type ServerMessage } from '@fd/shared';
import { WebSocketServer } from 'ws';
import { requestToken, tokensMatch } from './auth.js';
import { FlightError, type FlightRegistry, type Subscriber } from './flights.js';

const MAX_BODY = 64 * 1024;

// The renderer is a different origin (Vite dev server or file://). The token is the gate, not CORS.
const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'Authorization, Content-Type',
  'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
};

export function createDaemonServer(token: string, registry: FlightRegistry): http.Server {
  const server = http.createServer((req, res) => {
    handleHttp(req, res, token, registry).catch((err: unknown) => {
      sendJson(res, 500, { error: err instanceof Error ? err.message : String(err) });
    });
  });

  const wss = new WebSocketServer({ noServer: true, maxPayload: 1024 * 1024 });

  server.on('upgrade', (req, socket, head) => {
    const { pathname } = new URL(req.url ?? '/', 'http://127.0.0.1');
    if (pathname !== '/ws' || !tokensMatch(token, requestToken(req.headers, req.url))) {
      socket.end('HTTP/1.1 401 Unauthorized\r\nConnection: close\r\n\r\n');
      return;
    }
    wss.handleUpgrade(req, socket, head, (ws) => {
      const sub: Subscriber = {
        send: (msg: ServerMessage) => {
          if (ws.readyState === ws.OPEN) ws.send(JSON.stringify(msg));
        },
      };
      ws.on('message', (raw) => {
        const msg = parseMessage(ClientMessage, raw.toString());
        if (!msg) {
          sub.send({ type: 'error', message: 'invalid message' });
          return;
        }
        try {
          handleClientMessage(registry, sub, msg);
        } catch (err) {
          if (!(err instanceof FlightError)) throw err;
          sub.send({ type: 'error', message: err.message });
        }
      });
      ws.on('close', () => registry.detachAll(sub));
    });
  });

  return server;
}

function handleClientMessage(registry: FlightRegistry, sub: Subscriber, msg: ClientMessage): void {
  switch (msg.type) {
    case 'subscribe-flights':
      registry.subscribeFlights(sub);
      break;
    case 'attach':
      registry.attach(msg.flightId, sub);
      break;
    case 'detach':
      registry.detach(msg.flightId, sub);
      break;
    case 'input':
      registry.input(msg.flightId, msg.data);
      break;
    case 'resize':
      registry.resize(msg.flightId, msg.cols, msg.rows);
      break;
  }
}

async function handleHttp(
  req: http.IncomingMessage,
  res: http.ServerResponse,
  token: string,
  registry: FlightRegistry,
): Promise<void> {
  if (req.method === 'OPTIONS') {
    res.writeHead(204, CORS).end();
    return;
  }
  if (!tokensMatch(token, requestToken(req.headers, undefined))) {
    sendJson(res, 401, { error: 'unauthorized' });
    return;
  }

  const { pathname } = new URL(req.url ?? '/', 'http://127.0.0.1');
  if (pathname !== '/flights') {
    sendJson(res, 404, { error: 'not found' });
    return;
  }
  if (req.method === 'GET') {
    sendJson(res, 200, registry.list());
    return;
  }
  if (req.method !== 'POST') {
    sendJson(res, 405, { error: 'method not allowed' });
    return;
  }

  const body = await readBody(req);
  let json: unknown;
  try {
    json = JSON.parse(body);
  } catch {
    sendJson(res, 400, { error: 'invalid JSON' });
    return;
  }
  const parsed = CreateFlightRequest.safeParse(json);
  if (!parsed.success) {
    sendJson(res, 400, { error: parsed.error.message });
    return;
  }
  try {
    sendJson(res, 201, registry.create(parsed.data.cwd, parsed.data.args));
  } catch (err) {
    if (!(err instanceof FlightError)) throw err;
    sendJson(res, 400, { error: err.message });
  }
}

function readBody(req: http.IncomingMessage): Promise<string> {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks: Buffer[] = [];
    req.on('data', (chunk: Buffer) => {
      size += chunk.length;
      if (size > MAX_BODY) {
        reject(new Error('request body too large'));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
    req.on('error', reject);
  });
}

function sendJson(res: http.ServerResponse, status: number, body: unknown): void {
  if (res.headersSent) return;
  res.writeHead(status, { ...CORS, 'Content-Type': 'application/json' });
  res.end(JSON.stringify(body));
}
