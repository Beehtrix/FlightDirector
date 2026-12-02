// The Launch dialog's Mission form (docs/SPEC.md, Flight Director, step 1), kept pure so it can
// be tested: what the user fills in, and the request that starts the mission.
import {
  type CreateMissionRequest,
  MAX_MEMBER_CAP,
  type MissionPlan,
  planProblem,
  type SavedLaunch,
  type Settings,
} from '@fd/shared';
import { argsFor, flagValue } from './launchForm';

/** One member of a crew the user writes (Advanced, Write the crew yourself). */
export interface CrewRow {
  key: number;
  name: string;
  task: string;
  /** The files it owns, comma or line separated. */
  owns: string;
}

export interface MissionForm {
  /** The repo the mission works on, or null until one is chosen. */
  repo: string | null;
  goal: string;
  /** Advanced: everything below has a default. */
  name: string;
  base: string;
  mode: string;
  model: string;
  cap: string;
  testCommand: string;
  instructions: string;
  writeCrew: boolean;
  crew: CrewRow[];
}

export const EMPTY_MISSION: MissionForm = {
  repo: null,
  goal: '',
  name: '',
  base: '',
  mode: '',
  model: '',
  cap: '',
  testCommand: '',
  instructions: '',
  writeCrew: false,
  crew: [],
};

/** The goal a written crew gets when the user leaves the goal empty. */
export const CREW_GOAL = "Complete each member's task, merge their work, test it, and land it.";

/** Owned files as typed: comma or line separated, trimmed, empty ones dropped. */
export function parseOwns(text: string): string[] {
  return text
    .split(/[,\n]/)
    .map((p) => p.trim())
    .filter(Boolean);
}

/** The request that starts this mission, or a message saying what to fix. */
export function missionRequest(f: MissionForm): CreateMissionRequest | string {
  if (!f.repo) return 'Choose the repo the mission works on.';
  const crew = f.writeCrew ? f.crew : [];
  if (f.writeCrew && crew.length === 0)
    return 'Add a member to the crew, or let the Director plan it.';
  for (const m of crew) {
    if (!m.name.trim()) return 'Give every member a name.';
    if (!m.task.trim()) return `Give ${m.name.trim()} a task.`;
  }
  const names = crew.map((m) => m.name.trim().toLowerCase());
  if (new Set(names).size !== names.length) return 'Each member needs its own name.';
  const problem = planProblem({
    summary: '',
    members: crew.map((m) => ({ name: m.name.trim(), task: m.task.trim(), owns: [] })),
  });
  if (problem) return problem;
  const goal = f.goal.trim() || (f.writeCrew ? CREW_GOAL : '');
  if (!goal) return 'Say what the crew should do.';
  let cap: number | undefined;
  if (f.cap.trim()) {
    cap = Number(f.cap);
    if (!Number.isInteger(cap) || cap < 1 || cap > MAX_MEMBER_CAP) {
      return `Members at most is a whole number from 1 to ${MAX_MEMBER_CAP}.`;
    }
  }
  if (cap !== undefined && crew.length > cap) {
    return `The crew has ${crew.length} members, more than Members at most (${cap}).`;
  }
  const args = argsFor(f.mode, f.model);
  const plan: MissionPlan | undefined = crew.length
    ? {
        summary: 'Written by you.',
        members: crew.map((m) => ({
          name: m.name.trim(),
          task: m.task.trim(),
          owns: parseOwns(m.owns),
        })),
      }
    : undefined;
  return {
    repo: f.repo,
    goal,
    ...(f.name.trim() ? { name: f.name.trim() } : {}),
    ...(f.base.trim() ? { base: f.base.trim() } : {}),
    ...(args.length ? { args } : {}),
    ...(cap !== undefined ? { cap } : {}),
    ...(f.testCommand.trim() ? { testCommand: f.testCommand.trim() } : {}),
    ...(f.instructions.trim() ? { instructions: f.instructions.trim() } : {}),
    ...(plan ? { crew: plan } : {}),
  };
}

/**
 * A saved constellation (from before missions) as a mission with its crew written: the members'
 * names and tasks, its name, base, and Claude options. Missions replaced manual constellations,
 * so these keep working.
 */
export function missionFromSavedConstellation(
  launch: SavedLaunch,
  nextKey: () => number,
): MissionForm {
  const first = launch.flights[0];
  return {
    ...EMPTY_MISSION,
    repo: first?.repoPath ?? null,
    name: launch.constellation?.name ?? launch.name,
    base: launch.constellation?.base ?? '',
    mode: flagValue(first?.claudeArgs, '--permission-mode'),
    model: flagValue(first?.claudeArgs, '--model'),
    instructions: launch.constellation?.brief ?? '',
    writeCrew: true,
    crew: launch.flights.map((t) => ({
      key: nextKey(),
      name: t.name,
      task: t.prompt ?? '',
      owns: '',
    })),
  };
}

/** A saved mission back in the form, to start again or change (the reverse of missionRequest). */
export function formFromRequest(req: CreateMissionRequest, nextKey: () => number): MissionForm {
  const crew = req.crew?.members ?? [];
  return {
    ...EMPTY_MISSION,
    repo: req.repo,
    goal: req.crew && req.goal === CREW_GOAL ? '' : req.goal,
    name: req.name ?? '',
    base: req.base ?? '',
    mode: flagValue(req.args, '--permission-mode'),
    model: flagValue(req.args, '--model'),
    cap: req.cap !== undefined ? String(req.cap) : '',
    testCommand: req.testCommand ?? '',
    instructions: req.instructions ?? '',
    writeCrew: crew.length > 0,
    crew: crew.map((m) => ({
      key: nextKey(),
      name: m.name,
      task: m.task,
      owns: m.owns.join(', '),
    })),
  };
}

/** A new mission's form with the user's defaults from Settings in the fields still empty. */
export function withDefaults(f: MissionForm, defaults: Settings['missionDefaults']): MissionForm {
  return {
    ...f,
    cap: f.cap || (defaults?.cap !== undefined ? String(defaults.cap) : ''),
    mode: f.mode || (defaults?.mode ?? ''),
    model: f.model || (defaults?.model ?? ''),
  };
}
