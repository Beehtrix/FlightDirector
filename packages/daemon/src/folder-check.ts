import { stat } from 'node:fs/promises';

/** How long a folder may take to answer before it counts as not there. */
export const FOLDER_CHECK_MS = 3000;

/**
 * Whether `p` is a folder, answered within `ms`. A folder that does not answer in time (a dead
 * network path can hang for a minute) counts as not there, and the event loop is never blocked,
 * so other flights' hooks are still answered while this one waits.
 */
export function isDirectoryWithin(
  p: string,
  ms: number = FOLDER_CHECK_MS,
  statOf: (p: string) => Promise<{ isDirectory(): boolean }> = stat,
): Promise<boolean> {
  return new Promise((resolve) => {
    const timer = setTimeout(() => resolve(false), ms);
    statOf(p)
      .then(
        (s) => s.isDirectory(),
        () => false,
      )
      .then((is) => {
        clearTimeout(timer);
        resolve(is);
      });
  });
}
