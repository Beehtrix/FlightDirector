import { FitAddon } from '@xterm/addon-fit';
import { Terminal } from '@xterm/xterm';
import { useEffect, useRef } from 'react';
import type { DaemonClient } from './client';

export function Tile({ client, flightId }: { client: DaemonClient; flightId: string }) {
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

    const detach = client.attach(flightId, term.cols, term.rows, (msg) => {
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
      }
    });

    const input = term.onData((data) => client.input(flightId, data));
    const resize = term.onResize(({ cols, rows }) => client.resize(flightId, cols, rows));
    const observer = new ResizeObserver(() => fit.fit());
    observer.observe(el);

    return () => {
      observer.disconnect();
      input.dispose();
      resize.dispose();
      detach();
      term.dispose();
    };
  }, [client, flightId]);

  return <div ref={host} className="tile" />;
}
