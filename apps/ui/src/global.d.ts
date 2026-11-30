interface Window {
  /** Exposed by apps/desktop preload. Results are validated before use. */
  fd: import('../../desktop/src/preload-api').FdApi;
}
