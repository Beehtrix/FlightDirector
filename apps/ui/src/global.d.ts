interface Window {
  /** Exposed by apps/desktop preload. The result is validated with DaemonConnection. */
  fd: { getConnection(): Promise<unknown> };
}
