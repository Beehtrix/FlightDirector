import '@xterm/xterm/css/xterm.css';
import 'dockview-react/dist/styles/dockview.css';
import './styles.css';
import type { FlightInfo, LayoutsState } from '@fd/shared';
import { useEffect, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { Board } from './Board';
import { DaemonClient } from './client';
import {
  addFlight,
  ensureDevFlights,
  getConnection,
  getLayouts,
  openSocket,
  putLayouts,
} from './daemon';
import { useBoard } from './store';

type State =
  | { kind: 'loading' }
  | {
      kind: 'ready';
      client: DaemonClient;
      saveLayouts: (state: LayoutsState) => void;
      addFlight: () => Promise<FlightInfo | null>;
    }
  | { kind: 'error'; message: string };

function App() {
  const [state, setState] = useState<State>({ kind: 'loading' });

  useEffect(() => {
    let cancelled = false;
    let client: DaemonClient | undefined;
    (async () => {
      const conn = await getConnection();
      const [layouts] = await Promise.all([getLayouts(conn), ensureDevFlights(conn)]);
      if (cancelled) return;
      useBoard.setState({ layouts });
      const saveLayouts = (next: LayoutsState) => {
        useBoard.setState({ layouts: next });
        putLayouts(conn, next).catch((err: unknown) =>
          console.error('could not save layouts:', err),
        );
      };
      client = new DaemonClient(openSocket(conn), (flights) => useBoard.setState({ flights }));
      setState({ kind: 'ready', client, saveLayouts, addFlight: () => addFlight(conn) });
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
  return (
    <Board client={state.client} saveLayouts={state.saveLayouts} addFlight={state.addFlight} />
  );
}

const root = document.getElementById('root');
if (!root) throw new Error('missing #root');
createRoot(root).render(<App />);
