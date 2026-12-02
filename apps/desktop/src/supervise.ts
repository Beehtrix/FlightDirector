// What Electron main does when the daemon exits on its own. Kept free of electron so it can be
// unit tested; main.ts supplies the dialogs and the daemon start.

export interface SupervisorSteps<D> {
  /** True while the app is quitting, when the daemon's exit is expected. */
  quitting(): boolean;
  /** Ask the user; true to restart, false to quit. */
  askRestart(): Promise<boolean>;
  /** Start a fresh daemon. */
  start(): Promise<D>;
  /** Point the app at the new daemon (its port and token). */
  use(daemon: D): void;
  /** Watch the new daemon the same way. */
  rearm(daemon: D): void;
  /** Close pop-outs and reload the board, which reconnects with the new token. */
  reload(): void;
  /** The restart failed. */
  failed(err: unknown): void;
  quit(): void;
}

/**
 * The daemon stopped unexpectedly (its flights stopped with it): unless the app is quitting, offer
 * a fresh daemon, which offers to resume them. Restart starts it, points the app at it, watches it
 * too, and reloads the board; Quit, or a restart that fails, quits.
 */
export async function onDaemonClosed<D>(steps: SupervisorSteps<D>): Promise<void> {
  if (steps.quitting()) return;
  if (!(await steps.askRestart())) {
    steps.quit();
    return;
  }
  let daemon: D;
  try {
    daemon = await steps.start();
  } catch (err) {
    steps.failed(err);
    steps.quit();
    return;
  }
  steps.use(daemon);
  steps.rearm(daemon);
  steps.reload();
}
