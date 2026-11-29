import '@xterm/xterm/css/xterm.css';
import './styles.css';
import { useEffect, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { DaemonClient } from './client';
import { ensureDevFlights, getConnection, openSocket } from './daemon';
import { useBoard } from './store';
import { Tile } from './Tile';

type State =
  | { kind: 'loading' }
  | { kind: 'ready'; client: DaemonClient }
  | { kind: 'error'; message: string };

function App() {
  const [state, setState] = useState<State>({ kind: 'loading' });

  useEffect(() => {
    let cancelled = false;
    let client: DaemonClient | undefined;
    (async () => {
      const conn = await getConnection();
      await ensureDevFlights(conn);
      if (cancelled) return;
      client = new DaemonClient(openSocket(conn), (flights) => useBoard.setState({ flights }));
      setState({ kind: 'ready', client });
    })().catch((err: unknown) => {
      if (!cancelled) setState({ kind: 'error', message: String(err) });
    });
    return () => {
      cancelled = true;
      client?.close();
    };
  }, []);

  if (state.kind === 'loading') return <p className="status">Connecting to the daemon...</p>;
  if (state.kind === 'error')
    return <p className="status">Could not start the flights: {state.message}</p>;
  return <Board client={state.client} />;
}

function Board({ client }: { client: DaemonClient }) {
  const flights = useBoard((s) => s.flights);
  return (
    <div className="grid">
      {flights.map((f) => (
        <Tile key={f.id} client={client} flightId={f.id} />
      ))}
    </div>
  );
}

const root = document.getElementById('root');
if (!root) throw new Error('missing #root');
createRoot(root).render(<App />);
