// Close with Undo (pendingClose.ts, #207), and Stop and close (#247), as one hook (#304).
import { errorText, type FlightInfo } from '@fd/shared';
import type { DockviewApi, DockviewGroupPanel } from 'dockview-react';
import { useCallback, useEffect, useRef } from 'react';
import { missionOver } from './constellation';
import type { FlightActions } from './daemon';
import { flightPanels, removeFlightPanels, showFlight } from './dock';
import { flightLabel } from './layout';
import { closeFailed, closeHidden, closeSent, closeUndone } from './pendingClose';
import { confirmUnsaved, useBoard } from './store';

export interface CloseWithUndo {
  /** Close these flights now, with one Undo for all of them; asks first if a file tab would lose edits. */
  closeAll: (closing: FlightInfo[]) => void;
  /** Take back the last close: the flights come back, to the tiles they were in. */
  undoClose: () => void;
  /** Tell the daemon about the closes waiting on Undo; resolves once it has answered each. */
  flushClose: () => Promise<void>;
  /** Stop these flights, and close them together, with one Undo, once every one has exited. */
  stopAndClose: (targets: readonly FlightInfo[]) => void;
}

/**
 * Closing forgets a flight in the daemon for good, so the close is not sent at once: the flights
 * leave the list and the tiles now, and the daemon is told when the time for Undo is over, when
 * another close takes its place, or when the page goes (a reload, a reconnect, Quit). Undo shows
 * them again; nothing is started again. A worktree stays on disk, which the Undo line says.
 */
export function useCloseWithUndo({
  api,
  actions,
  flights,
  list,
  focusList,
  onError,
}: {
  api: DockviewApi | null;
  actions: Pick<FlightActions, 'close' | 'stop'>;
  /** The flights as pushed, to see when a stopped batch has exited. */
  flights: readonly FlightInfo[];
  /** The flight list, so a close or Undo made in it keeps the keyboard there. */
  list: { readonly current: HTMLElement | null };
  focusList: () => void;
  onError: (message: string) => void;
}): CloseWithUndo {
  const latest = useRef({ actions, onError });
  latest.current = { actions, onError };

  const flushClose = useCallback(async () => {
    const waiting = useBoard.getState().undo;
    if (!waiting) return;
    useBoard.setState(closeSent);
    await Promise.all(
      waiting.ids.map((id) =>
        latest.current.actions.close(id).catch((err: unknown) => {
          useBoard.setState((s) => closeFailed(s, id));
          latest.current.onError(`Could not close a flight: ${errorText(err)}`);
        }),
      ),
    );
  }, []);
  useEffect(() => {
    const onPageHide = () => void flushClose();
    window.addEventListener('pagehide', onPageHide);
    // Quit, from anywhere (the tray too), waits for these before it stops the daemon.
    const stopFlushing = window.fd.onFlushCloses(flushClose);
    return () => {
      window.removeEventListener('pagehide', onPageHide);
      stopFlushing();
      void flushClose();
    };
  }, [flushClose]);

  // The tiles the flights that wait on Undo were in, to put them back.
  const closedTiles = useRef(new Map<string, DockviewGroupPanel>());
  const inList = () => list.current?.contains(document.activeElement) ?? false;

  const closeFlights = (closing: FlightInfo[]) => {
    if (closing.length === 0) return;
    void flushClose();
    // Closed from the list (Delete on its row), focus stays in the list: taking the flight's tile
    // away moves focus to the tile that shows next.
    const fromList = inList();
    closedTiles.current = new Map();
    for (const f of closing) {
      const panel = api?.getPanel(f.id);
      if (panel) closedTiles.current.set(f.id, panel.group);
      if (api) removeFlightPanels(api, f.id);
    }
    useBoard.setState((s) =>
      closeHidden(
        s,
        closing,
        s.missions.filter(missionOver).map((m) => m.id),
      ),
    );
    if (fromList) focusList();
  };

  const undoClose = () => {
    // Undone from the list (Ctrl+Z), focus stays in the list: a tile put back would take it.
    const fromList = inList();
    useBoard.setState(closeUndone);
    if (!api) return;
    for (const [id, group] of closedTiles.current) {
      const flight = useBoard.getState().flights.find((f) => f.id === id);
      if (!flight) continue;
      showFlight(
        api,
        flight,
        api.groups.includes(group) ? { group, position: 'center' } : undefined,
      );
    }
    closedTiles.current = new Map();
    // After the tile has drawn: an active flight tile takes the keyboard as it appears.
    if (fromList) requestAnimationFrame(focusList);
  };

  // Closing takes the flight's file tabs with it, so ask first if any has unsaved edits: those
  // would be lost, so that question stays a dialog.
  const closeAll = (closing: FlightInfo[]) => {
    const tabs = api ? closing.flatMap((f) => flightPanels(api, f.id).map((p) => p.id)) : [];
    if (!api || confirmUnsaved('Close', tabs)) closeFlights(closing);
  };

  // A flight whose stop failed, or that is gone, leaves its batch.
  const closeOnExit = useRef<Set<string>[]>([]);
  const stopAndClose = (targets: readonly FlightInfo[]) => {
    const batch = new Set(targets.map((f) => f.id));
    closeOnExit.current.push(batch);
    for (const f of targets) {
      latest.current.actions.stop(f.id).catch((err: unknown) => {
        batch.delete(f.id);
        latest.current.onError(`Could not stop ${flightLabel(f)}: ${errorText(err)}`);
      });
    }
  };
  const latestCloseAll = useRef(closeAll);
  latestCloseAll.current = closeAll;
  useEffect(() => {
    const byId = new Map(flights.map((f) => [f.id, f]));
    for (const batch of closeOnExit.current) {
      for (const id of batch) if (!byId.has(id)) batch.delete(id);
      const ended = [...batch].flatMap((id) => byId.get(id) ?? []);
      if (ended.some((f) => f.exit === null)) continue;
      batch.clear();
      latestCloseAll.current(ended);
    }
    closeOnExit.current = closeOnExit.current.filter((b) => b.size > 0);
  }, [flights]);

  return { closeAll, undoClose, flushClose, stopAndClose };
}
