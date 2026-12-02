// The Launch dialog's form logic, kept pure so it can be tested (docs/SPEC.md, Launches): rows
// in the dialog, the options shared by every flight, and how they turn into flight templates and
// back from a saved launch.
import {
  branchSlug,
  type ConstellationRef,
  FLIGHT_COLORS,
  FlightTemplate,
  landingBranch,
  memberBranch,
  type SavedLaunch,
} from '@fd/shared';

/** Whether two Windows folder paths are the same folder: any case, either slash, no trailing one. */
export function samePath(a: string, b: string): boolean {
  const norm = (p: string) => p.replace(/\//g, '\\').replace(/\\+$/, '').toLowerCase();
  return norm(a) === norm(b);
}

export interface Row {
  key: number;
  include: boolean;
  name: string;
  repoPath: string;
  color: string;
  /** Run in its own git worktree on `branch`, created from `base` (empty means HEAD). */
  worktree: boolean;
  branch: string;
  base: string;
  /** This flight's own first prompt, or null to use the prompt shared by every flight. */
  prompt: string | null;
  /** The own prompt's text while it is switched off, so switching it back on restores it. */
  draft?: string;
}

/** Switch a row's own prompt on or off, keeping its text either way. */
export function toggleOwnPrompt(row: Row): Pick<Row, 'prompt' | 'draft'> {
  return row.prompt === null
    ? { prompt: row.draft ?? '', draft: undefined }
    : { prompt: null, draft: row.prompt };
}

/** What applies to every flight in the launch, unless a row has its own prompt. */
export interface Shared {
  prompt: string;
  mode: string;
  model: string;
  /** Extra folders Claude may use (--add-dir), absolute paths. */
  addDirs?: readonly string[];
}

/** A default branch for a flight's worktree: flight/<name as a branch-safe slug>. */
export function branchFor(name: string): string {
  return `flight/${branchSlug(name, 'work')}`;
}

export { memberBranch };

/** What a new constellation's brief says until the user changes it (docs/SPEC.md, Constellation). */
export const DEFAULT_BRIEF =
  'You are one of several agents working on this repo at once, each on its own branch in its own worktree. Stay within your task, commit your work on your branch as you go, and do not merge, rebase, or push.';

/** A constellation's options in the Launch dialog. An empty base means the repo's HEAD. */
export interface ConstellationForm {
  name: string;
  base: string;
  brief: string;
}

/** A member's first prompt: the brief, a blank line, then its task (either may be empty). */
export function memberPrompt(brief: string, task: string): string {
  return [brief.trim(), task.trim()].filter(Boolean).join('\n\n');
}

/** Starting a constellation: which one the members join, and the brief their prompts start with. */
export interface ConstellationStart {
  ref: ConstellationRef;
  brief: string;
}

/**
 * A member's first prompt and task, from its template's prompt (which is its task): the prompt is
 * the brief then the task, and the task alone is kept for the other members to see.
 */
export function memberFields(
  task: string | undefined,
  brief: string,
): { prompt?: string; task?: string } {
  const prompt = memberPrompt(brief, task ?? '');
  return { ...(prompt ? { prompt } : {}), ...(task?.trim() ? { task: task.trim() } : {}) };
}

/**
 * What starting a saved launch sends: its templates, and for a saved constellation, which
 * constellation the members join (`idFor` gives its id from its name: the running one of that
 * name, or a new UUID; see constellationIdFor) and its brief.
 */
export function startPlan(
  launch: SavedLaunch,
  idFor: (name: string) => string,
): { templates: FlightTemplate[]; constellation?: ConstellationStart } {
  const c = launch.constellation;
  if (!c) return { templates: launch.flights };
  return {
    templates: launch.flights,
    constellation: { ref: { id: idFor(c.name), name: c.name }, brief: c.brief ?? '' },
  };
}

/**
 * A constellation's rows as member templates, or a message saying what to fix: one repo, a name,
 * every member in a worktree (its branch, or memberBranch by default) from the base, and each
 * row's own prompt as its task. The brief is added at start (memberFields), not saved in each.
 */
export function memberTemplatesFrom(
  rows: readonly Row[],
  shared: Shared,
  c: ConstellationForm,
): FlightTemplate[] | string {
  if (!c.name.trim()) return 'Name the constellation.';
  const repo = rows[0]?.repoPath;
  if (repo === undefined) return 'Add the repo, then a member for each task.';
  if (!rows.every((r) => samePath(r.repoPath, repo))) {
    return 'A constellation works on one repo. Remove the other folders.';
  }
  const untasked = rows.find((r) => !r.prompt?.trim());
  if (untasked) return `Give ${untasked.name.trim() || 'each member'} a task.`;
  const members = rows.map((r) => ({
    ...r,
    worktree: true,
    branch: r.branch.trim() || memberBranch(c.name, r.name),
    base: c.base,
    prompt: r.prompt ?? '',
  }));
  const landing = landingBranch(c.name);
  const seen = new Set<string>();
  for (const m of members) {
    const key = m.branch.toLowerCase();
    if (key === landing)
      return `${m.name}: ${landing} is where finished members merge. Pick another branch.`;
    if (seen.has(key)) return `Two members would use the branch ${m.branch}. Give each its own.`;
    seen.add(key);
  }
  return templatesFrom(members, { ...shared, prompt: '' });
}

/** A name not already used in `taken` (case-insensitive): `base`, then "base 2", "base 3", ... */
export function uniqueName(base: string, taken: readonly string[]): string {
  const used = new Set(taken.map((t) => t.toLowerCase()));
  if (!used.has(base.toLowerCase())) return base;
  for (let n = 2; ; n++) if (!used.has(`${base} ${n}`.toLowerCase())) return `${base} ${n}`;
}

/** Permission modes a launch offers. The two that skip prompts entirely are left out on purpose. */
export const MODES = [
  { value: '', label: 'Your usual setting' },
  { value: 'manual', label: 'Manual: ask first' },
  { value: 'acceptEdits', label: 'Accept edits' },
  { value: 'auto', label: 'Auto' },
  { value: 'plan', label: 'Plan' },
] as const;

/** The shared options as claude flags (all on the daemon's allowlist). */
export function argsFor(mode: string, model: string, addDirs: readonly string[] = []): string[] {
  return [
    ...(mode ? ['--permission-mode', mode] : []),
    ...(model.trim() ? ['--model', model.trim()] : []),
    ...addDirs.flatMap((dir) => ['--add-dir', dir]),
  ];
}

/** Every value given for `flag` in `args`, in order. */
export function flagValues(args: readonly string[] | undefined, flag: string): string[] {
  const out: string[] = [];
  for (let i = 0; i < (args?.length ?? 0); i++) {
    const value = args?.[i + 1];
    if (args?.[i] === flag && value !== undefined) out.push(value);
  }
  return out;
}

/** The value after `flag` in `args`, or ''. */
export function flagValue(args: readonly string[] | undefined, flag: string): string {
  const i = args?.indexOf(flag) ?? -1;
  return i >= 0 ? (args?.[i + 1] ?? '') : '';
}

/**
 * A saved launch as dialog rows and shared options. When every flight has the same first prompt
 * (or none), it is the shared prompt; otherwise each row keeps its own, so saving again never
 * loses one. The permission mode, model, and extra folders come from the first flight, since the
 * dialog sets them for all. A saved constellation also gives its name, base, and brief.
 */
export function rowsFromLaunch(
  launch: SavedLaunch,
  nextKey: () => number,
): { rows: Row[]; shared: Shared; constellation: ConstellationForm | null } {
  const prompts = launch.flights.map((t) => t.prompt ?? '');
  // A constellation member's prompt is its own task, never a shared prompt.
  const same = !launch.constellation && prompts.every((p) => p === prompts[0]);
  const first = launch.flights[0];
  return {
    rows: launch.flights.map((t, i) => ({
      key: nextKey(),
      include: true,
      name: t.name,
      repoPath: t.repoPath,
      color: t.color ?? (FLIGHT_COLORS[i % FLIGHT_COLORS.length] as string),
      worktree: t.worktree !== undefined,
      branch: t.worktree?.branch ?? '',
      base: t.worktree?.base ?? '',
      prompt: same ? null : (t.prompt ?? ''),
    })),
    shared: {
      prompt: same ? (prompts[0] ?? '') : '',
      mode: flagValue(first?.claudeArgs, '--permission-mode'),
      model: flagValue(first?.claudeArgs, '--model'),
      addDirs: flagValues(first?.claudeArgs, '--add-dir'),
    },
    constellation: launch.constellation
      ? {
          name: launch.constellation.name,
          base: launch.constellation.base ?? '',
          brief: launch.constellation.brief ?? '',
        }
      : null,
  };
}

/** Flight templates for these rows, or a message saying what to fix. */
export function templatesFrom(rows: readonly Row[], shared: Shared): FlightTemplate[] | string {
  const names = rows.map((r) => r.name.trim().toLowerCase());
  if (new Set(names).size !== names.length) return 'Each flight needs its own name.';
  const args = argsFor(shared.mode, shared.model, shared.addDirs);
  const out: FlightTemplate[] = [];
  for (const r of rows) {
    const prompt = r.prompt ?? shared.prompt;
    const parsed = FlightTemplate.safeParse({
      name: r.name,
      repoPath: r.repoPath,
      color: r.color,
      ...(prompt.trim() ? { prompt } : {}),
      ...(args.length ? { claudeArgs: args } : {}),
      ...(r.worktree
        ? {
            worktree: {
              branch: r.branch.trim(),
              ...(r.base.trim() ? { base: r.base.trim() } : {}),
            },
          }
        : {}),
    });
    if (!parsed.success) {
      return `${r.name || r.repoPath}: ${parsed.error.issues[0]?.message ?? 'invalid'}`;
    }
    out.push(parsed.data);
  }
  return out;
}

/**
 * The Launch dialog's tip for where the user is: what to do next, by mode (Flights or Mission)
 * and how many rows there are so far.
 */
export function launchTip(mission: boolean, rows: number): string {
  if (mission) {
    return 'Choose a repo and say what you want done. A Flight Director plans the crew and shows you the plan; once you approve, it runs it and lands the result on your base branch.';
  }
  if (rows === 0) return 'Add one or more folders. Each one becomes a flight.';
  return 'Untick a row to leave it out. Worktree gives a flight its own branch, and Prompt its own first prompt. Ctrl+Enter launches.';
}

/** What a launch says when some of its flights did not start, naming each with its error. */
export function notStartedNote(
  started: number,
  failed: readonly { name: string; error: string }[],
): string {
  return `${started} started. Not started: ${failed.map((f) => `${f.name} (${f.error})`).join('; ')}`;
}
