// The Assistant's quick actions (docs/SPEC.md, Assistant): saved prompts the user starts with one
// click. Built-in ones can be hidden and the user adds their own, as with mission templates.
import type { QuickActionGroup, Settings } from './hotkeys.js';

export interface QuickAction {
  /** A built-in one's id; the user's own have none. */
  id?: string;
  name: string;
  /**
   * What is typed to the Assistant. `{flight}` is the flight the user was last in and `{repo}`
   * its folder. One that ends with `...` is left for the user to finish before it is sent.
   */
  prompt: string;
  /** The group it is shown in; the user's own go in Yours unless they pick another. */
  group?: QuickActionGroup;
}

export const ASSISTANT_QUICK_ACTIONS: readonly Required<QuickAction>[] = [
  {
    id: 'needs-me',
    group: 'Board',
    name: 'What needs me?',
    prompt:
      'What needs me right now? Check every flight and mission: permission cards, plans to approve, flights that stopped to ask, and anything that failed. Report most urgent first, one line each. Then, for each thing that needs a decision from me and that you can carry out, ask me with the AskUserQuestion tool, never as a numbered list for me to answer in text: one question for each, naming the flight or mission, with 2 to 4 concrete options and the one you recommend first, marked (Recommended). When I have answered, carry out each answer. For what only I can decide in the app, say where.',
  },
  {
    id: 'today',
    group: 'Board',
    name: 'Summarize today',
    prompt:
      'Summarize what every flight did today: one or two lines each, what it finished, and what is still open.',
  },
  {
    id: 'issue',
    group: 'Upkeep',
    name: 'Start a flight on an issue...',
    prompt: 'In {repo}, start a flight in its own worktree on issue ...',
  },
  {
    id: 'mission',
    group: 'Missions',
    name: 'Plan a mission for...',
    prompt: 'Start a mission in {repo} for this goal: ...',
  },
  {
    id: 'tidy',
    group: 'Wrap up',
    name: 'Tidy up finished flights',
    prompt:
      'Which flights have finished and are just sitting there? List them with what each one did, then ask me before closing any of them.',
  },
  {
    id: 'tests',
    group: 'Board',
    name: "Check every flight's tests",
    prompt:
      'Ask every flight that is idle or done whether its tests pass, by prompting each one to run them and report. Then tell me which pass and which fail.',
  },
];

/** The quick actions to show: the user's own first, then the built-in ones they have not hidden. */
export function quickActions(settings: Settings): QuickAction[] {
  const hidden = new Set(settings.assistant?.hiddenQuickActions ?? []);
  return [
    ...(settings.assistant?.quickActions ?? []),
    ...ASSISTANT_QUICK_ACTIONS.filter((a) => !hidden.has(a.id)),
  ];
}

/**
 * A quick action's prompt with its placeholders filled in, and whether to send it or leave it for
 * the user to finish (it ended with `...`). Null when it uses a placeholder there is no value for.
 * A value is put in as it is, on one line: it is the user's own flight name or folder.
 */
export function fillQuickAction(
  prompt: string,
  at: { flight?: string | undefined; repo?: string | undefined },
): { text: string; send: boolean } | null {
  let missing = false;
  const filled = prompt.replace(/\{(flight|repo)\}/g, (_all, key: 'flight' | 'repo') => {
    const value = at[key]?.replace(/\s+/g, ' ').trim();
    if (!value) missing = true;
    return value ?? '';
  });
  if (missing) return null;
  const open = /\.\.\.\s*$/.test(filled);
  return { text: open ? filled.replace(/\.\.\.\s*$/, '') : filled, send: !open };
}

/** The quick action a repeat names: a built-in id, or the name of one of the user's own. */
export function quickActionByKey(settings: Settings, key: string): QuickAction | null {
  return quickActions(settings).find((a) => (a.id ?? a.name) === key) ?? null;
}

/** Why this quick action cannot repeat, or null when it can (with `repo` for its `{repo}`). */
export function repeatRefusal(action: QuickAction, repo: string | undefined): string | null {
  if (/\{flight\}/.test(action.prompt)) {
    return 'it works on the flight you were last in, which a repeat cannot know';
  }
  if (/\.\.\.\s*$/.test(action.prompt)) return 'it is left for you to finish before it is sent';
  if (/\{repo\}/.test(action.prompt) && !repo) return 'it needs a repo: pick one for the repeat';
  return null;
}
