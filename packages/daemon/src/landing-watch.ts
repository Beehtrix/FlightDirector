// The mission log's git lines (docs/SPEC.md, Flight Director, step 5): when a Director's branch
// moves (it merged a member, or committed a fix), each new commit on it goes into the log. Read
// with fixed read-only git queries after the Director runs a shell command or finishes a turn.
import { type FlightInfo, type HookPayload, landingBranch } from '@fd/shared';
import type { RunGit } from './git.js';
import type { MissionService } from './missions.js';

/** New commits logged at once, so a big merge does not flood the log. */
const MAX_LINES = 10;

/** `git log` lines as `<short sha> <subject>`, newest last. */
export function parseCommitLines(out: string): string[] {
  return out
    .split('\n')
    .map((l) => l.trim())
    .filter(Boolean)
    .reverse();
}

export class LandingWatch {
  readonly #missions: MissionService;
  readonly #run: RunGit;
  readonly #delay: number;
  readonly #seen = new Map<string, string>();
  readonly #timers = new Map<string, ReturnType<typeof setTimeout>>();

  constructor(missions: MissionService, run: RunGit, delayMs = 1500) {
    this.#missions = missions;
    this.#run = run;
    this.#delay = delayMs;
  }

  /** Look at a mission's branch again shortly; repeated calls within the delay make one look. */
  schedule(missionId: string): void {
    clearTimeout(this.#timers.get(missionId));
    this.#timers.set(
      missionId,
      setTimeout(() => {
        this.#timers.delete(missionId);
        this.check(missionId).catch((err: unknown) =>
          console.error('daemon: could not read a mission branch:', err),
        );
      }, this.#delay),
    );
  }

  /** Log the commits on the mission's branch since the last look (since the base, the first time). */
  async check(missionId: string): Promise<void> {
    const mission = this.#missions.get(missionId);
    if (!mission || mission.landedAt !== null) return;
    const landing = `refs/heads/${landingBranch(mission.name)}`;
    // No branch (yet, or any more): nothing to log.
    const tip = await this.#run(mission.repo, ['rev-parse', '--verify', '--quiet', landing]).then(
      (out) => out.trim(),
      () => '',
    );
    if (!tip) return;
    const from = this.#seen.get(missionId) ?? mission.base;
    this.#seen.set(missionId, tip);
    if (from === tip) return;
    const out = await this.#run(mission.repo, [
      'log',
      '--first-parent',
      `--max-count=${MAX_LINES}`,
      '--format=%h %s',
      `${from}..${tip}`,
    ]);
    for (const line of parseCommitLines(out)) {
      await this.#missions.log(missionId, { kind: 'git', text: `Your branch: ${line}` });
    }
  }

  dispose(): void {
    for (const t of this.#timers.values()) clearTimeout(t);
    this.#timers.clear();
  }
}

/** Look at a Director's branch after it runs a shell command or finishes a turn. */
export function wireLandingWatch(
  registry: {
    onHook(listener: (flightId: string, payload: HookPayload) => void): void;
    list(): FlightInfo[];
  },
  watch: LandingWatch,
): void {
  registry.onHook((flightId, payload) => {
    const event = payload.hook_event_name;
    if (event !== 'Stop' && !(event === 'PostToolUse' && payload.tool_name === 'Bash')) return;
    const f = registry.list().find((x) => x.id === flightId);
    if (f?.role === 'director' && f.constellation) watch.schedule(f.constellation.id);
  });
}
