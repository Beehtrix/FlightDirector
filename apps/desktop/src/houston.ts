// Pure helpers for Houston (docs/SPEC.md, Notifications): which flights newly need the user, and
// the small taskbar overlay badge, drawn in code. The tray icons are files in assets/.

export interface BlockedFlight {
  id: string;
  name: string;
  notice: string | null;
}

/**
 * Flights in `now` that were not in `before`: each gets one toast when it becomes blocked (or
 * crashes).
 */
export function newlyBlocked<T extends { id: string }>(
  before: ReadonlySet<string>,
  now: readonly T[],
) {
  return now.filter((f) => !before.has(f.id));
}

/** The tray's one-line summary, for example "3 flights, 1 needs you". */
export function traySummary(active: number, blocked: number): string {
  const flights = active === 0 ? 'No flights' : `${active} flight${active === 1 ? '' : 's'}`;
  return blocked === 0 ? flights : `${flights}, ${blocked} need${blocked === 1 ? 's' : ''} you`;
}

/**
 * A filled circle as a BGRA bitmap (Electron's nativeImage.createFromBitmap format on Windows,
 * checked by round-tripping through toPNG), with a one-pixel soft edge. Pixels outside the
 * circle are transparent. Windows 11 may draw the taskbar overlay in its accent color anyway.
 */
export function circleBitmap(size: number, [r, g, b]: readonly [number, number, number]): Buffer {
  const bmp = Buffer.alloc(size * size * 4);
  const c = (size - 1) / 2;
  const radius = size / 2 - 0.5;
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const coverage = Math.max(0, Math.min(1, radius + 0.5 - Math.hypot(x - c, y - c)));
      const i = (y * size + x) * 4;
      bmp[i] = b;
      bmp[i + 1] = g;
      bmp[i + 2] = r;
      bmp[i + 3] = Math.round(coverage * 255);
    }
  }
  return bmp;
}
