import { type DaemonConnection, parseMessage, ServerMessage } from '@fd/shared';
import { FitAddon } from '@xterm/addon-fit';
import { Terminal } from '@xterm/xterm';
import { useEffect, useRef } from 'react';
import { openSocket, send } from './daemon';

export function Tile({ conn, flightId }: { conn: DaemonConnection; flightId: string }) {
  const host = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const el = host.current;
    if (!el) return;

    const term = new Terminal({
      fontFamily: '"Cascadia Mono", Consolas, monospace',
      fontSize: 13,
      theme: { background: '#1e1e1e' },
    });
    const fit = new FitAddon();
    term.loadAddon(fit);
    term.open(el);
    fit.fit();
    term.focus();

    const ws = openSocket(conn);
    ws.onopen = () => {
      // Size first, so the snapshot is serialized at this tile's size.
      send(ws, { type: 'resize', flightId, cols: term.cols, rows: term.rows });
      send(ws, { type: 'attach', flightId });
    };
    ws.onmessage = (event) => {
      const msg = parseMessage(ServerMessage, String(event.data));
      if (!msg) return;
      switch (msg.type) {
        case 'snapshot':
          term.reset();
          term.write(msg.data);
          break;
        case 'output':
          term.write(msg.data);
          break;
        case 'exited':
          term.write(`\r\n[flight exited with code ${msg.exit.exitCode}]\r\n`);
          break;
        case 'error':
          console.error('daemon:', msg.message);
          break;
      }
    };

    const input = term.onData((data) => send(ws, { type: 'input', flightId, data }));
    const resize = term.onResize(({ cols, rows }) =>
      send(ws, { type: 'resize', flightId, cols, rows }),
    );
    const observer = new ResizeObserver(() => fit.fit());
    observer.observe(el);

    return () => {
      observer.disconnect();
      input.dispose();
      resize.dispose();
      ws.close();
      term.dispose();
    };
  }, [conn, flightId]);

  return <div ref={host} className="tile" />;
}
