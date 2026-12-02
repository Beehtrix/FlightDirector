// Where the board and pop-out windows were, kept in userData/window-state.json by Electron main so
// they reopen there. Window chrome, not flight state, so it lives here rather than in the daemon.
import { readFileSync, writeFileSync } from 'node:fs';

export interface Rect {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface WindowState {
  board?: { bounds: Rect; maximized: boolean };
  /** The last pop-out's bounds, for the next one. */
  popout?: Rect;
}

/** How much of a saved window must still be on a display for it to reopen there. */
const MIN_VISIBLE = { width: 200, height: 120 };

function isRect(v: unknown): v is Rect {
  if (typeof v !== 'object' || v === null) return false;
  const r = v as Record<string, unknown>;
  return (['x', 'y', 'width', 'height'] as const).every(
    (k) => typeof r[k] === 'number' && Number.isFinite(r[k]) && Math.abs(r[k] as number) < 100_000,
  );
}

/** The valid parts of a saved window-state.json. Pure. */
export function parseWindowState(json: unknown): WindowState {
  const o = typeof json === 'object' && json !== null ? (json as Record<string, unknown>) : {};
  const out: WindowState = {};
  const board = o.board as Record<string, unknown> | undefined;
  if (board && isRect(board.bounds)) {
    out.board = { bounds: board.bounds, maximized: board.maximized === true };
  }
  if (isRect(o.popout)) out.popout = o.popout;
  return out;
}

/**
 * The saved bounds if enough of them is on one of the current displays' work areas, else
 * undefined (a monitor was unplugged or rearranged), so the window opens at its defaults. Pure.
 */
export function onScreen(bounds: Rect | undefined, areas: readonly Rect[]): Rect | undefined {
  if (!bounds || bounds.width < MIN_VISIBLE.width || bounds.height < MIN_VISIBLE.height) {
    return undefined;
  }
  const visible = areas.some((a) => {
    const w = Math.min(bounds.x + bounds.width, a.x + a.width) - Math.max(bounds.x, a.x);
    const h = Math.min(bounds.y + bounds.height, a.y + a.height) - Math.max(bounds.y, a.y);
    return w >= MIN_VISIBLE.width && h >= MIN_VISIBLE.height;
  });
  return visible ? bounds : undefined;
}

export function readWindowState(file: string): WindowState {
  try {
    return parseWindowState(JSON.parse(readFileSync(file, 'utf8')));
  } catch {
    return {};
  }
}

/** Best effort: losing a window position is never worth an error. */
export function writeWindowState(file: string, state: WindowState): void {
  try {
    writeFileSync(file, `${JSON.stringify(state)}\n`);
  } catch {}
}
