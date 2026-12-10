// Rebindable hotkeys (docs/SPEC.md, Hotkeys). A binding is a string like "Ctrl+Alt+N": modifiers
// in the order Ctrl, Alt, Shift, then one key. Keys are physical positions (KeyboardEvent.code),
// so bindings work on any keyboard layout. The same string is an Electron accelerator, which is
// how the global ones are registered.
import { z } from 'zod';

/**
 * The permission modes a flight or a mission may start with: those the dialogs offer. The modes
 * that skip prompts entirely (bypassPermissions, dontAsk) are refused, for a mission's whole crew
 * as for one flight.
 */
export const PERMISSION_MODES = ['manual', 'acceptEdits', 'auto', 'plan'] as const;

/**
 * Drive-letter (C:\ or C:/), UNC (\\server), or POSIX root. Not node:path, because the renderer
 * validates with these schemas too. One rule for every absolute path the schemas accept.
 */
export const ABSOLUTE_PATH = /^(?:[A-Za-z]:[\\/]|\\\\|\/)/;

export const HotkeyAction = z.enum([
  'nextFlight',
  'showHide',
  'switcher',
  'preset1',
  'preset2',
  'preset4',
  'preset8',
  'gitPanel',
  'filesPanel',
  'sidebar',
  'flightList',
  'listView',
  'findInTile',
  'launch',
  'mission',
  'assistant',
  'help',
  'quit',
]);
export type HotkeyAction = z.infer<typeof HotkeyAction>;

/** What each action does, for the hotkeys dialog. */
export const HOTKEY_LABELS: Record<HotkeyAction, string> = {
  nextFlight: 'Next flight that needs you (works from any app)',
  showHide: 'Show or hide FlightDirector (works from any app)',
  switcher: 'Go to a flight',
  preset1: 'Layout: 1 tile',
  preset2: 'Layout: 2 tiles',
  preset4: 'Layout: 4 tiles',
  preset8: 'Layout: 8 tiles',
  gitPanel: 'Show or hide the side panel (Files and Git)',
  filesPanel: 'Show the Files view',
  sidebar: 'Collapse the flight list to a rail of status dots, or show it again',
  flightList: 'Move focus to the flight list, for its arrow keys',
  listView: 'Switch between tiles and the list view',
  findInTile: "Find in the focused tile's scrollback",
  launch: 'New launch: start flights in several folders',
  mission: 'New mission: a Flight Director plans and runs a crew on one repo',
  assistant: 'Go to the Assistant (works from any app)',
  help: 'Open the guide: how FlightDirector works',
  quit: 'Quit FlightDirector',
};

/** Registered with the OS by Electron main, so they work while another app has focus. */
export const GLOBAL_ACTIONS: readonly HotkeyAction[] = ['nextFlight', 'showHide', 'assistant'];

export const DEFAULT_HOTKEYS: Record<HotkeyAction, string> = {
  nextFlight: 'Ctrl+Alt+F12',
  showHide: 'Ctrl+Alt+Space',
  switcher: 'Ctrl+Alt+K',
  preset1: 'Ctrl+Alt+1',
  preset2: 'Ctrl+Alt+2',
  preset4: 'Ctrl+Alt+4',
  preset8: 'Ctrl+Alt+8',
  gitPanel: 'Ctrl+Alt+B',
  filesPanel: 'Ctrl+Alt+E',
  sidebar: 'Ctrl+Alt+S',
  flightList: 'Ctrl+Alt+J',
  listView: 'Ctrl+Alt+L',
  findInTile: 'Ctrl+Alt+F',
  launch: 'Ctrl+Shift+L',
  mission: 'Ctrl+Shift+M',
  assistant: 'Ctrl+Alt+F11',
  help: 'F1',
  quit: 'Ctrl+Shift+Q',
};

const KEY = /^(?:[A-Z]|[0-9]|F(?:[1-9]|1[0-9]|2[0-4])|Space)$/;
const BINDING = /^(?:Ctrl\+)?(?:Alt\+)?(?:Shift\+)?[A-Za-z0-9]+$/;

/**
 * A binding the app will register: the same rule as the hotkeys dialog (bindingProblem), so one
 * written into settings.json by hand or sent by another client cannot take Ctrl+K from the terminal.
 */
export const Binding = z
  .string()
  .max(40)
  .regex(BINDING)
  .refine(
    (b) => bindingProblem(b) === null,
    'needs two of Ctrl, Alt, and Shift, or a function key',
  );

/** Terminal font size in pixels, for tiles and pop-outs. */
export const TERMINAL_FONT_SIZE = { default: 13, min: 9, max: 24 } as const;

/** How many goal templates of their own a user keeps, and how long a template's name is. */
export const MAX_MISSION_TEMPLATES = 30;
export const MAX_TEMPLATE_NAME = 40;
/** The longest goal a template keeps: a mission's own goal cap. */
export const MAX_TEMPLATE_GOAL = 8000;

/** The Assistant's levels (docs/SPEC.md, Assistant): what it may do in the app. */
export const ASSISTANT_LEVELS = ['limited', 'full'] as const;
export type AssistantLevel = (typeof ASSISTANT_LEVELS)[number];

/** How many quick actions of their own a user keeps for the Assistant, and how long one is. */
export const MAX_QUICK_ACTIONS = 30;
export const MAX_QUICK_ACTION_NAME = 40;
export const MAX_QUICK_ACTION_PROMPT = 4000;

/** The groups quick actions are shown in; the user's own go in Yours unless they pick another. */
export const QUICK_ACTION_GROUPS = [
  'Board',
  'Wrap up',
  'Issues',
  'Missions',
  'Upkeep',
  'Yours',
] as const;
export type QuickActionGroup = (typeof QUICK_ACTION_GROUPS)[number];

/** How often a repeating quick action may run, in minutes. */
export const REPEAT_MINUTES = { min: 10, max: 1440 } as const;

/**
 * One quick action repeating (docs/SPEC.md, Assistant, Autopilot): a built-in id or the name of
 * one of the user's own, how often, and the folder that fills `{repo}` for the whole repeat.
 * Only the user sets it; settings.json only records it, and a run starts with it off.
 */
export const AssistantRepeat = z.object({
  action: z.string().trim().min(1).max(80),
  minutes: z.number().int().min(REPEAT_MINUTES.min).max(REPEAT_MINUTES.max),
  repo: z.string().max(1024).regex(ABSOLUTE_PATH, 'must be an absolute path').optional(),
});
export type AssistantRepeat = z.infer<typeof AssistantRepeat>;

/** Saved overrides; actions not listed use their default. */
export const Settings = z.object({
  hotkeys: z.partialRecord(HotkeyAction, Binding).optional(),
  /**
   * Where launch worktrees go: <root>\<repo>\<flight>. Unset means beside each repo:
   * <repo's parent>\.flights\<repo>\<flight>.
   */
  worktreeRoot: z.string().max(1024).regex(ABSOLUTE_PATH, 'must be an absolute path').optional(),
  /** Opt-in: a toast when a flight finishes while the board is not in front. */
  toastOnDone: z.boolean().optional(),
  terminalFontSize: z
    .number()
    .int()
    .min(TERMINAL_FONT_SIZE.min)
    .max(TERMINAL_FONT_SIZE.max)
    .optional(),
  /**
   * What a new mission's Advanced settings start with (docs/SPEC.md, Flight Director): the member
   * cap (1 to MAX_MEMBER_CAP, 12), the permission mode, and the model. Unset uses the built-in ones.
   */
  missionDefaults: z
    .object({
      cap: z.number().int().min(1).max(12).optional(),
      mode: z.enum(PERMISSION_MODES).optional(),
      model: z.string().trim().min(1).max(100).optional(),
    })
    .optional(),
  /**
   * The user's own goal templates for missions (docs/SPEC.md, Flight Director, step 7): a short
   * name for the chip and the goal text it fills in.
   */
  missionTemplates: z
    .array(
      z.object({
        name: z.string().trim().min(1).max(MAX_TEMPLATE_NAME),
        goal: z.string().trim().min(1).max(MAX_TEMPLATE_GOAL),
      }),
    )
    .max(MAX_MISSION_TEMPLATES)
    .optional(),
  /** Built-in goal templates the user hid, by id. */
  hiddenMissionTemplates: z.array(z.string().max(40)).max(40).optional(),
  /** Standing instructions given to the Director of every mission. */
  directorInstructions: z.string().trim().min(1).max(4000).optional(),
  /**
   * The Assistant (docs/SPEC.md, Assistant): on unless `enabled` is false. Its own Claude Code
   * permission mode and model apply the next time it starts. Quick actions are saved prompts for
   * it: the user's own, and the built-in ones they hid, by id.
   */
  assistant: z
    .object({
      enabled: z.boolean().optional(),
      /**
       * How much it may do in the app: `limited` (the default), or `full`, where it acts as the
       * user. Only the user changes it, in Settings; no tool of the Assistant's can.
       */
      mode: z.enum(ASSISTANT_LEVELS).optional(),
      permissionMode: z.enum(PERMISSION_MODES).optional(),
      model: z.string().trim().min(1).max(100).optional(),
      /** Its own session may use Claude in Chrome (`claude --chrome`), from its next start. */
      chrome: z.boolean().optional(),
      quickActions: z
        .array(
          z.object({
            name: z.string().trim().min(1).max(MAX_QUICK_ACTION_NAME),
            prompt: z.string().trim().min(1).max(MAX_QUICK_ACTION_PROMPT),
            group: z.enum(QUICK_ACTION_GROUPS).optional(),
          }),
        )
        .max(MAX_QUICK_ACTIONS)
        .optional(),
      hiddenQuickActions: z.array(z.string().max(40)).max(40).optional(),
      /** The repeating quick action, as last set; the daemon holds the one in force. */
      repeat: AssistantRepeat.optional(),
    })
    .optional(),
});
export type Settings = z.infer<typeof Settings>;

/** The Assistant's level as saved: Limited unless the user chose Full. */
export function assistantLevel(settings: Settings): AssistantLevel {
  return settings.assistant?.mode === 'full' ? 'full' : 'limited';
}

/** Whether the Assistant runs: on by default, for new installs and existing users alike. */
export function assistantEnabled(settings: Settings): boolean {
  return settings.assistant?.enabled !== false;
}

/** The binding for every action: the user's overrides over the defaults. */
export function resolveHotkeys(settings: Settings): Record<HotkeyAction, string> {
  return { ...DEFAULT_HOTKEYS, ...settings.hotkeys };
}

/** The terminal font size to use: the user's choice, or the default. */
export function terminalFontSize(settings: Settings): number {
  return settings.terminalFontSize ?? TERMINAL_FONT_SIZE.default;
}

export interface KeyLike {
  ctrlKey: boolean;
  altKey: boolean;
  shiftKey: boolean;
  metaKey: boolean;
  code: string;
  /** KeyboardEvent's; true for 'AltGraph' while AltGr is held. */
  getModifierState?(key: string): boolean;
}

/** The key part of a binding for a KeyboardEvent.code, or null for keys that cannot be bound. */
function keyOf(code: string): string | null {
  if (/^Key[A-Z]$/.test(code)) return code.slice(3);
  if (/^Digit[0-9]$/.test(code)) return code.slice(5);
  if (/^F(?:[1-9]|1[0-9]|2[0-4])$/.test(code)) return code;
  if (code === 'Space') return 'Space';
  return null;
}

/**
 * The binding a key press makes, or null (a lone modifier, the Windows key, an unbindable key, or
 * AltGr: Windows reports it as Ctrl+Alt, and on many layouts it types characters such as the
 * euro sign or brackets, which must reach the terminal or editor).
 */
export function bindingFromEvent(e: KeyLike): string | null {
  if (e.metaKey || e.getModifierState?.('AltGraph')) return null;
  const key = keyOf(e.code);
  if (!key) return null;
  return [e.ctrlKey && 'Ctrl', e.altKey && 'Alt', e.shiftKey && 'Shift', key]
    .filter(Boolean)
    .join('+');
}

/** Whether a key press is exactly this binding (no extra modifiers). */
export function matchesBinding(binding: string, e: KeyLike): boolean {
  return bindingFromEvent(e) === binding;
}

/**
 * Why a binding cannot be used, or null if it can. Combinations with one modifier (Ctrl+K,
 * Alt+F) belong to the terminal and Claude Code's prompt, so a binding needs two of Ctrl, Alt,
 * and Shift, or a function key.
 */
export function bindingProblem(binding: string): string | null {
  const parts = binding.split('+');
  const key = parts.at(-1) ?? '';
  const mods = parts.slice(0, -1);
  if (!KEY.test(key) || !BINDING.test(binding)) return 'That key cannot be used.';
  if (/^F\d+$/.test(key)) return null;
  if (mods.length < 2) {
    return 'Use two of Ctrl, Alt, and Shift (or a function key). Keys with one modifier, like Ctrl+K, belong to the terminal.';
  }
  return null;
}

/** Actions that share a binding with another action. */
export function conflicts(bindings: Record<HotkeyAction, string>): HotkeyAction[] {
  const seen = new Map<string, HotkeyAction[]>();
  for (const action of HotkeyAction.options) {
    const list = seen.get(bindings[action]) ?? [];
    list.push(action);
    seen.set(bindings[action], list);
  }
  return [...seen.values()].filter((l) => l.length > 1).flat();
}
