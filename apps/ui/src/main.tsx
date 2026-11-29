import '@xterm/xterm/css/xterm.css';
import './styles.css';
import type { DaemonConnection } from '@fd/shared';
import { useEffect, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { ensureFlight, getConnection } from './daemon';
import { Tile } from './Tile';

type State =
  | { kind: 'loading' }
  | { kind: 'ready'; conn: DaemonConnection; flightId: string }
  | { kind: 'error'; message: string };

function App() {
  const [state, setState] = useState<State>({ kind: 'loading' });

  useEffect(() => {
    let cancelled = false;
    (async () => {
      const conn = await getConnection();
      const flight = await ensureFlight(conn);
      if (!cancelled) setState({ kind: 'ready', conn, flightId: flight.id });
    })().catch((err: unknown) => {
      if (!cancelled) setState({ kind: 'error', message: String(err) });
    });
    return () => {
      cancelled = true;
    };
  }, []);

  if (state.kind === 'loading') return <p className="status">Connecting to the daemon...</p>;
  if (state.kind === 'error')
    return <p className="status">Could not start the flight: {state.message}</p>;
  return <Tile conn={state.conn} flightId={state.flightId} />;
}

const root = document.getElementById('root');
if (!root) throw new Error('missing #root');
createRoot(root).render(<App />);
