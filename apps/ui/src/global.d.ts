interface Window {
  /** Exposed by apps/desktop preload. Results are validated before use. */
  fd: {
    getConnection(): Promise<unknown>;
    /** Opens a folder picker; resolves to the chosen absolute path, or null if cancelled. */
    pickFolder(): Promise<unknown>;
    /** Ctrl+Alt+N was pressed (a global hotkey). Returns a function that stops listening. */
    onNextFlight(listener: () => void): () => void;
  };
}
