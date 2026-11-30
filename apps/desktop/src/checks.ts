// Checks on values the page sends to Electron main. They do not import electron, so they can be
// unit tested.

/**
 * The URL to open in the user's browser, or null. Only https://github.com links, so a page can
 * never make the app open an arbitrary program or file.
 */
export function allowedExternalUrl(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return null;
  }
  return url.protocol === 'https:' && url.hostname === 'github.com' ? url.href : null;
}

/** Whether a flight id from the page is safe to key a pop-out window and its URL by. */
export function isPopoutId(raw: unknown): raw is string {
  return typeof raw === 'string' && /^[\w-]{1,64}$/.test(raw);
}

/**
 * The dev server to load instead of the built UI (FD_UI_URL, set by pnpm dev), or null. Never in
 * the installed app, and only an http URL on this machine.
 */
export function devUiUrl(raw: string | undefined, packaged: boolean): string | null {
  if (packaged || !raw) return null;
  try {
    const url = new URL(raw);
    const local = url.hostname === '127.0.0.1' || url.hostname === 'localhost';
    return url.protocol === 'http:' && local ? url.href : null;
  } catch {
    return null;
  }
}
