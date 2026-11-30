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
