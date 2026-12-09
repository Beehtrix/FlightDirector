// Window control (docs/SPEC.md, Assistant): what the Assistant's window tools take, checked by the
// daemon before it asks Electron main and by main again before it acts.
import { z } from 'zod';

/** The most text one window_type sends. */
export const MAX_WINDOW_TYPE = 2000;

/**
 * The keys window_key may send, by their Electron names. No Ctrl, no Alt, no function keys: every
 * app hotkey needs two modifiers or a function key, so none of them can be sent, Quit and the
 * Assistant's own key included.
 */
export const WINDOW_KEYS = {
  Enter: 'Enter',
  Escape: 'Escape',
  Tab: 'Tab',
  Up: 'Up',
  Down: 'Down',
  Left: 'Left',
  Right: 'Right',
  Home: 'Home',
  End: 'End',
  PageUp: 'PageUp',
  PageDown: 'PageDown',
  Backspace: 'Backspace',
  Delete: 'Delete',
  Space: 'Space',
} as const;
export type WindowKey = keyof typeof WINDOW_KEYS;
/** The characters that go with a key, for controls that take text. */
export const WINDOW_KEY_CHARS: Partial<Record<WindowKey, string>> = { Enter: '\r', Space: ' ' };

const windowName = z.string().min(1).max(64).optional();
const point = z.number().int().min(0).max(20_000);

/** Each window tool's arguments. */
export const WINDOW_INPUTS = {
  window_look: z.object({ window: windowName }),
  window_click: z
    .object({
      window: windowName,
      id: z.number().int().min(1).max(100_000).optional(),
      x: point.optional(),
      y: point.optional(),
      button: z.enum(['left', 'right']).optional(),
      double: z.boolean().optional(),
    })
    .refine((a) => a.id !== undefined || (a.x !== undefined && a.y !== undefined), {
      message: 'give the id of a control from window_look, or x and y',
    }),
  window_type: z.object({ window: windowName, text: z.string().min(1).max(MAX_WINDOW_TYPE) }),
  window_key: z.object({
    window: windowName,
    key: z.enum(Object.keys(WINDOW_KEYS) as [WindowKey, ...WindowKey[]]),
    shift: z.boolean().optional(),
  }),
  window_scroll: z.object({
    window: windowName,
    x: point,
    y: point,
    dy: z.number().int().min(-5000).max(5000),
  }),
  app_update: z.object({}),
};

/** What the page says of a point, and of what has the keyboard (apps/ui assistantDrive.ts). */
export const WINDOW_SPOT = z.object({
  x: z.number(),
  y: z.number(),
  name: z.string(),
  protected: z.boolean(),
});
export const WINDOW_FOCUS = z.object({
  name: z.string(),
  protected: z.boolean(),
  none: z.boolean(),
});
