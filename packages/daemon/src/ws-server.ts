// The WebSocket the windows subscribe on: flight lists, terminals, and pushes.
import type http from 'node:http';
import { ClientMessage, errorText, parseMessage, type ServerMessage } from '@fd/shared';
import { WebSocketServer } from 'ws';
import { requestToken, tokensMatch } from './auth.js';
import { outputGate } from './backpressure.js';
import { FlightError, type FlightRegistry, type Subscriber } from './flights.js';
import { missionList } from './mission-start.js';
import type { MissionService } from './missions.js';
import type { Services } from './routes/types.js';

function handleClientMessage(
  registry: FlightRegistry,
  missions: MissionService,
  sub: Subscriber,
  msg: ClientMessage,
): void {
  switch (msg.type) {
    case 'subscribe-flights':
      registry.subscribeFlights(sub);
      break;
    case 'attach':
      registry.attach(msg.flightId, sub);
      break;
    case 'seen':
      registry.seen(msg.flightId);
      break;
    case 'set-muted':
      registry.setMuted(msg.flightId, msg.muted);
      break;
    case 'set-name': {
      // A mission knows its Director and members by name (ownership, the Director's tools), so
      // theirs stay as they are.
      const flight = registry.list().find((f) => f.id === msg.flightId);
      if (flight?.constellation && missions.get(flight.constellation.id)) break;
      registry.setName(msg.flightId, msg.name);
      break;
    }
    case 'send-prompt':
      registry.sendPrompt(msg.flightId);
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

/**
 * Take WebSocket upgrades on `/ws` that carry the daemon's token: each window subscribes there to
 * the flight list, its tiles' terminals, and the pushes (missions, cards, notes, sign-in).
 */
export function attachWebSocket(server: http.Server, token: string, services: Services): void {
  const { registry, resume, notes, missions } = services;
  const wss = new WebSocketServer({ noServer: true, maxPayload: 1024 * 1024 });

  server.on('upgrade', (req, socket, head) => {
    // Node hands the socket over with no error listener, and nothing here is in a request
    // handler's catch: a throw or a socket error would be uncaught and end every flight. Anyone
    // on this PC can send an upgrade without the token, so neither may happen.
    socket.on('error', () => {});
    let allowed = false;
    try {
      const { pathname } = new URL(req.url ?? '/', 'http://127.0.0.1');
      allowed = pathname === '/ws' && tokensMatch(token, requestToken(req.headers, req.url));
    } catch {
      // A request target that is not a URL ("//") is refused like any other.
    }
    if (!allowed) {
      socket.end('HTTP/1.1 401 Unauthorized\r\nConnection: close\r\n\r\n');
      return;
    }
    wss.handleUpgrade(req, socket, head, (ws) => {
      // A client that stops reading misses terminal output instead of filling the daemon's
      // memory; attaching again once it has caught up sends the snapshot that replaces it.
      const gate = outputGate(ws, (flightId) => registry.attach(flightId, sub));
      const sub: Subscriber = { send: (msg: ServerMessage) => gate.send(msg) };
      ws.on('message', (raw) => {
        const msg = parseMessage(ClientMessage, raw.toString());
        if (!msg) {
          sub.send({ type: 'error', message: 'invalid message' });
          return;
        }
        try {
          handleClientMessage(registry, missions, sub, msg);
          if (msg.type === 'detach') gate.forget(msg.flightId);
          // The board says so while flights are not being saved for resume.
          if (msg.type === 'subscribe-flights' && resume.unsaved()) {
            sub.send({ type: 'resume-unsaved', unsaved: true });
          }
          if (msg.type === 'subscribe-flights') {
            for (const [constellationId, list] of notes.all()) {
              sub.send({ type: 'board-notes', constellationId, notes: list });
            }
            // Sent even when empty, so a window knows the list has arrived (a restored mission
            // tab waits for it before saying its mission is gone).
            sub.send({ type: 'missions', missions: missionList(services) });
            sub.send({ type: 'permissions', permissions: services.permissions.flightCards() });
            sub.send({ type: 'sign-in', state: services.signIn.state() });
            sub.send({ type: 'assistant-asks', asks: services.asks.cards() });
            sub.send({ type: 'assistant-level', state: services.assistant.state() });
          }
        } catch (err) {
          // One flight's failure must never take down the daemon and every other flight.
          if (!(err instanceof FlightError))
            console.error('daemon: websocket message failed:', err);
          sub.send({ type: 'error', message: errorText(err) });
        }
      });
      // ws closes the socket itself on a bad frame (too large, not UTF-8), then reports it here.
      // Unheard, the error would be thrown and end the daemon.
      ws.on('error', (err) => console.error('daemon: websocket closed on an error:', err.message));
      ws.on('close', () => {
        gate.dispose();
        registry.detachAll(sub);
      });
    });
  });
}
