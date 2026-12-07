import os from 'node:os';
import path from 'node:path';
import type { DaemonReady } from '@fd/shared';
import { generateToken } from './auth.js';
import {
  branchStartWith,
  ConflictWatch,
  isAncestorWith,
  revParseWith,
  wireConflictWatch,
} from './conflicts.js';
import { ErrorLog, toolVersion } from './diagnostics.js';
import { FileService } from './files.js';
import { FlightRegistry } from './flights.js';
import { GitService, runGit } from './git.js';
import { GitWatch, gitIgnoresWith, wireGitWatch } from './git-watch.js';
import { LandingWatch, wireLandingWatch } from './landing-watch.js';
import { LaunchStore, LayoutStore, SettingsStore } from './layouts.js';
import { MissionService } from './missions.js';
import { PermissionDesk } from './permissions.js';
import { listenLocal } from './port.js';
import { runPreflight } from './preflight.js';
import { createClaudeSpawner } from './pty.js';
import { RecentStore } from './recent.js';
import { ResumeLog, resumableRecords } from './resume.js';
import { createDaemonServer } from './server.js';
import { shutdownDaemon } from './shutdown.js';
import { surviveStrayErrors } from './stray-errors.js';
import { WorktreeRepoStore, WorktreeService } from './worktrees.js';

// Electron main passes its userData folder. Without it, layouts, flights, settings, and launches
// are kept in memory only, and hook settings files go to the temp folder.
const dataDir = process.env.FD_DATA_DIR;
const startedAt = Date.now();
// Kept from the first line on, so the diagnostics report has what went wrong while starting too.
const errors = new ErrorLog();
errors.capture(console);

const token = generateToken();
let daemonUrl = '';
// Looked up once: the daemon's PATH does not change while it runs.
const preflight = runPreflight();
const registry = new FlightRegistry(
  createClaudeSpawner({
    daemonUrl: () => daemonUrl,
    hooksDir: path.join(dataDir ?? path.join(os.tmpdir(), 'FlightDirector'), 'hooks'),
  }),
  undefined,
  undefined,
  undefined,
  preflight.missing.includes('curl'),
);
const layouts = new LayoutStore(dataDir ? path.join(dataDir, 'layouts.json') : null);
const resume = await ResumeLog.open(dataDir ? path.join(dataDir, 'flights.json') : null);
registry.onChange(() => {
  resume
    .saveLive(resumableRecords(registry.list(), Date.now()))
    .catch((err) => console.error('daemon: saving flights.json failed:', err));
});
const git = new GitService();
// Git panel refreshes: when a flight's repo changes on disk, and whenever Claude finishes a turn.
const gitWatch = new GitWatch(
  (cwd) => git.root(cwd),
  (flightId) => registry.announce({ type: 'git-changed', flightId }),
  undefined,
  // A repo can hold these (when the home folder is a repo); they change all the time.
  [
    ...(dataDir ? [dataDir] : []),
    path.join(os.homedir(), '.claude'),
    path.join(os.homedir(), 'AppData'),
  ],
  undefined,
  // And so can whatever the repo's own .gitignore names (#291).
  gitIgnoresWith(runGit),
);
wireGitWatch(registry, gitWatch);
// Constellations: predicted merge conflicts between members, after each member's turn.
const conflictWatch = new ConflictWatch({
  flights: () => registry.list(),
  publish: (flightId, conflicts, merged) => registry.setConflicts(flightId, conflicts, merged),
  revParse: revParseWith(runGit),
  isAncestor: isAncestorWith(runGit),
  branchStart: branchStartWith(runGit),
});
wireConflictWatch(registry, conflictWatch);
const settings = new SettingsStore(dataDir ? path.join(dataDir, 'settings.json') : null);
const launches = new LaunchStore(dataDir ? path.join(dataDir, 'launches.json') : null);
const worktreeRepos = new WorktreeRepoStore(
  dataDir ? path.join(dataDir, 'worktree-repos.json') : null,
);
const recent = new RecentStore(dataDir ? path.join(dataDir, 'recent.json') : null);
// Flight Director missions: their records, and a log per mission.
const missions = new MissionService(
  dataDir ? path.join(dataDir, 'missions.json') : null,
  dataDir ? path.join(dataDir, 'missions') : null,
);
await missions.load();
// Each new commit on a Director's branch goes into its mission's log.
const landingWatch = new LandingWatch(missions, runGit);
wireLandingWatch(registry, landingWatch);
await landingWatch
  .prime()
  .catch((err: unknown) => console.error('daemon: could not read the mission branches:', err));
// Permission cards for mission flights; released on shutdown so Quit never waits on one.
const permissions = new PermissionDesk();
const server = createDaemonServer(token, {
  registry,
  layouts,
  resume,
  git,
  settings,
  files: new FileService(git),
  launches,
  worktrees: new WorktreeService(git),
  worktreeRepos,
  recent,
  conflictWatch,
  missions,
  permissions,
  preflight,
  diagnostics: {
    // Electron main passes the app's version; the daemon has none of its own.
    appVersion: process.env.FD_APP_VERSION ?? null,
    errors,
    startedAt,
    versionOf: toolVersion,
    // This package's folder (the parent of dist), so a stack keeps the daemon's own file names.
    appDir: path.dirname(import.meta.dirname),
  },
});

listenLocal(server).then(
  (port) => {
    daemonUrl = `http://127.0.0.1:${port}`;
    const ready: DaemonReady = { type: 'ready', port, token };
    process.stdout.write(`${JSON.stringify(ready)}\n`);
  },
  (err: unknown) => {
    console.error('daemon: could not listen:', err);
    process.exit(1);
  },
);

let stopping = false;
function shutdown(): void {
  if (stopping) return;
  stopping = true;
  conflictWatch.dispose();
  permissions.dispose();
  landingWatch.dispose();
  // Pending JSON writes finish first (bounded), so the last change before Quit is kept.
  void shutdownDaemon(resume, registry, server, [
    layouts,
    settings,
    launches,
    worktreeRepos,
    recent,
    missions,
  ]).finally(() => process.exit(0));
}

// The parent holds our stdin open. When it closes (parent quit or crashed), stop all flights.
if (!process.stdin.isTTY) {
  process.stdin.on('end', shutdown);
  process.stdin.resume();
}
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
// A stray rejection or a throw in an event callback must never take every flight down with the
// daemon (only Quit stops them). Set up last, so a failure while starting still ends the daemon.
surviveStrayErrors(process, (message) => registry.announce({ type: 'error', message }));
