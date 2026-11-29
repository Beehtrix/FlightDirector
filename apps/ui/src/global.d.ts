interface Window {
  /** Exposed by apps/desktop preload. Results are validated before use. */
  fd: {
    getConnection(): Promise<unknown>;
    /** Opens a folder picker; resolves to the chosen absolute path, or null if cancelled. */
    pickFolder(): Promise<unknown>;
  };
}
