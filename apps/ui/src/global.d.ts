interface Window {
  /** Exposed by apps/desktop preload. Results are validated before use. */
  fd: {
    getConnection(): Promise<unknown>;
    /** Opens a folder picker; resolves to the chosen absolute path, or null if cancelled. */
    pickFolder(): Promise<unknown>;
    /** Which flights need the user (a HoustonState), for toasts, the taskbar, and the tray. */
    setHouston(state: unknown): void;
    /** Open a GitHub https link in the default browser; anything else is ignored. */
    openExternal(url: string): void;
    /**
     * Register the global hotkeys (action to binding). Resolves to the actions another app
     * already holds, which are not active.
     */
    setGlobalHotkeys(bindings: Record<string, string>): Promise<unknown>;
    /** Quit FlightDirector; Electron main confirms first if any flight is working. */
    quit(): void;
    /** A Houston toast was clicked; focus that flight. Returns a function that stops listening. */
    onFocusFlight(listener: (flightId: unknown) => void): () => void;
    /** Ctrl+Alt+N was pressed (a global hotkey). Returns a function that stops listening. */
    onNextFlight(listener: () => void): () => void;
  };
}
