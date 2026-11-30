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

/** The parts of an Electron IPC event that say who sent it. */
export interface IpcSender {
  sender: { mainFrame: unknown };
  senderFrame: unknown;
}

/**
 * Whether a message comes from the page of the window whose webContents is `expected`, and from
 * its main frame, never another window or a frame inside it.
 */
export function fromWindow(event: IpcSender, expected: unknown): boolean {
  return event.sender === expected && event.senderFrame === event.sender.mainFrame;
}

/**
 * Whether a sender may have the daemon connection. The token unlocks every flight, so only the
 * main frame of one of the app's own windows (the board and pop-outs) gets it.
 */
export function mayGetConnection(event: IpcSender, isAppWindow: boolean): boolean {
  return isAppWindow && event.senderFrame === event.sender.mainFrame;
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
