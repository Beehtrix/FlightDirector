interface Window {
  /** Exposed by apps/desktop preload. Results are validated before use. */
  fd: {
    getConnection(): Promise<unknown>;
    /** Opens a folder picker; resolves to the chosen absolute path, or null if cancelled. */
    pickFolder(): Promise<unknown>;
    /** Which flights need the user (a HoustonState), for toasts, the taskbar, and the tray. */
    setHouston(state: unknown): void;
    /** A Houston toast was clicked; focus that flight. Returns a function that stops listening. */
    onFocusFlight(listener: (flightId: unknown) => void): () => void;
    /** Ctrl+Alt+N was pressed (a global hotkey). Returns a function that stops listening. */
    onNextFlight(listener: () => void): () => void;
  };
}
