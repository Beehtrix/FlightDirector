import { existsSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));

/**
 * The folder of the built UI: beside the app in an installed build (packaging copies it to ui/),
 * or the monorepo's apps/ui/dist when run from the repo (FlightDirector.cmd). The board loads its
 * index.html, and the daemon's phone listener serves the same files as the phone page.
 */
export function uiDir(): string {
  const installed = path.join(here, '..', 'ui');
  return existsSync(path.join(installed, 'index.html'))
    ? installed
    : path.join(here, '..', '..', 'ui', 'dist');
}
