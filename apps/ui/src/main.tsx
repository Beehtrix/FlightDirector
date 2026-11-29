import '@xterm/xterm/css/xterm.css';
import './styles.css';
import type { DaemonConnection } from '@fd/shared';
import { useEffect, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { ensureDevFlights, getConnection } from './daemon';
import { Tile } from './Tile';

type State =
  | { kind: 'loading' }
  | { kind: 'ready'; conn: DaemonConnection; flightIds: string[] }
  | { kind: 'error'; message: string };

function App() {
  const [state, setState] = useState<State>({ kind: 'loading' });

  useEffect(() => {
    let cancelled = false;
    (async () => {
      const conn = await getConnection();
      const flights = await ensureDevFlights(conn);
      if (!cancelled) setState({ kind: 'ready', conn, flightIds: flights.map((f) => f.id) });
    })().catch((err: unknown) => {
      if (!cancelled) setState({ kind: 'error', message: String(err) });
    });
    return () => {
      cancelled = true;
    };
  }, []);

  if (state.kind === 'loading') return <p className="status">Connecting to the daemon...</p>;
  if (state.kind === 'error')
    return <p className="status">Could not start the flights: {state.message}</p>;
  return (
    <div className="grid">
      {state.flightIds.map((id) => (
        <Tile key={id} conn={state.conn} flightId={id} />
      ))}
    </div>
  );
}

const root = document.getElementById('root');
if (!root) throw new Error('missing #root');
createRoot(root).render(<App />);
