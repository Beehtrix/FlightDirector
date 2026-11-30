import path from 'node:path';
import { HoustonState } from '@fd/shared';
import { type BrowserWindow, ipcMain, Menu, Notification, nativeImage, Tray } from 'electron';
import { fromWindow } from './checks.js';
import { circleBitmap, newlyBlocked, traySummary } from './houston.js';
import { assets, showWindow } from './windows.js';

const RED = [241, 76, 76] as const;

/** The taskbar overlay badge (Windows 11 may draw it in the accent color anyway). */
function redDot(size = 16) {
  return nativeImage.createFromBitmap(circleBitmap(size, RED), { width: size, height: size });
}

/** The tray icon, normal or with the red "needs you" badge; the @2x file is picked on high DPI. */
function trayImage(alert: boolean) {
  return nativeImage.createFromPath(path.join(assets, alert ? 'tray-alert.png' : 'tray.png'));
}

export interface AppTray {
  /** Show a one-line summary in the tooltip and menu, and the red dot while anything is blocked. */
  update(summary: string, blocked: boolean): void;
  /** Show a one-time note from the tray icon. */
  note(title: string, content: string): void;
}

/** The tray icon: click to show the window; its menu shows the counts, the window, and Quit. */
export function createTray(win: BrowserWindow, requestQuit: () => void): AppTray {
  const tray = new Tray(trayImage(false));
  tray.on('click', () => showWindow(win));
  const update = (summary: string, blocked: boolean) => {
    tray.setImage(trayImage(blocked));
    tray.setToolTip(`FlightDirector: ${summary}`);
    tray.setContextMenu(
      Menu.buildFromTemplate([
        { label: summary, enabled: false },
        { type: 'separator' },
        { label: 'Show FlightDirector', click: () => showWindow(win) },
        { label: 'Quit FlightDirector', click: requestQuit },
      ]),
    );
  };
  update(traySummary(0, 0), false);
  return { update, note: (title, content) => tray.displayBalloon({ title, content }) };
}

/**
 * Houston: a toast when a flight newly needs the user (unless the window has focus, where the
 * badge is already in view), a red overlay on the taskbar button, and a red tray dot while any
 * flight needs the user. Clicking a toast focuses that flight.
 */
export function startHouston(win: BrowserWindow, tray: AppTray): void {
  let blocked = new Set<string>();
  // Held so click handlers stay alive, and closed once the flight no longer needs the user.
  const toasts = new Map<string, Notification>();

  ipcMain.on('fd:houston', (event, raw: unknown) => {
    if (!fromWindow(event, win.webContents)) return;
    const parsed = HoustonState.safeParse(raw);
    if (!parsed.success) return;
    const now = parsed.data.blocked;

    if (!win.isFocused() && Notification.isSupported()) {
      for (const flight of newlyBlocked(blocked, now)) {
        const toast = new Notification({
          title: `${flight.name} needs you`,
          body: flight.notice ?? 'Claude is waiting for you.',
        });
        toast.on('click', () => {
          showWindow(win);
          win.webContents.send('fd:focus-flight', flight.id);
        });
        toast.show();
        toasts.set(flight.id, toast);
      }
    }
    for (const [id, toast] of toasts) {
      if (!now.some((f) => f.id === id)) {
        toast.close();
        toasts.delete(id);
      }
    }
    blocked = new Set(now.map((f) => f.id));

    const count = now.length;
    const summary = traySummary(parsed.data.active, count);
    win.setOverlayIcon(count > 0 ? redDot() : null, count > 0 ? summary : '');
    tray.update(summary, count > 0);
  });
}
