import { TILE_SCROLLBACK } from '@fd/shared';
import { FitAddon } from '@xterm/addon-fit';
import { Terminal } from '@xterm/xterm';
import { useEffect, useRef } from 'react';
import type { DaemonClient } from './client';

export function Tile({
  client,
  flightId,
  focused,
}: {
  client: DaemonClient;
  flightId: string;
  focused: boolean;
}) {
  const host = useRef<HTMLDivElement>(null);
  const term = useRef<Terminal | null>(null);

  useEffect(() => {
    const el = host.current;
    if (!el) return;

    const t = new Terminal({
      fontFamily: '"Cascadia Mono", Consolas, monospace',
      fontSize: 13,
      scrollback: TILE_SCROLLBACK,
      theme: { background: '#0f1114' },
    });
    const fit = new FitAddon();
    t.loadAddon(fit);
    t.open(el);
    fit.fit();
    term.current = t;

    const detach = client.attach(flightId, t.cols, t.rows, (msg) => {
      switch (msg.type) {
        case 'snapshot':
          t.reset();
          t.write(msg.data);
          break;
        case 'output':
          t.write(msg.data);
          break;
        case 'exited':
          t.write(`\r\n[flight exited with code ${msg.exit.exitCode}]\r\n`);
          break;
      }
    });

    const input = t.onData((data) => client.input(flightId, data));
    const resize = t.onResize(({ cols, rows }) => client.resize(flightId, cols, rows));
    const observer = new ResizeObserver(() => fit.fit());
    observer.observe(el);

    return () => {
      observer.disconnect();
      input.dispose();
      resize.dispose();
      detach();
      term.current = null;
      t.dispose();
    };
  }, [client, flightId]);

  useEffect(() => {
    if (focused) term.current?.focus();
  }, [focused]);

  return <div ref={host} className="tile" />;
}
