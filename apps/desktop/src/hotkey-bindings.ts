// Registering the global hotkeys with the OS. Kept free of electron so it can be unit tested;
// global-hotkeys.ts passes Electron's globalShortcut.

/** The part of Electron's globalShortcut this needs. */
export interface Shortcuts {
  /** False when the binding is already taken, by another app or by this one. */
  register(binding: string, run: () => void): boolean;
  unregister(binding: string): void;
}

/**
 * Re-register every action with its new binding and return the actions whose binding could not
 * be taken. `current` (what is registered now) is updated in place. Every old binding is released
 * before any new one is taken: registering one action at a time fails when two actions swap
 * bindings, since the first would ask for a key the second still holds. `usable` says whether a
 * binding may be registered at all; one that may not is left unregistered and not reported.
 */
export function applyBindings<A extends string>(
  shortcuts: Shortcuts,
  current: Partial<Record<A, string>>,
  bindings: Record<A, string>,
  run: Record<A, () => void>,
  usable: (binding: string) => boolean,
): A[] {
  const actions = Object.keys(run) as A[];
  for (const action of actions) {
    const old = current[action];
    if (old) shortcuts.unregister(old);
    delete current[action];
  }
  const failed: A[] = [];
  for (const action of actions) {
    const binding = bindings[action];
    if (!usable(binding)) continue;
    if (shortcuts.register(binding, run[action])) current[action] = binding;
    else failed.push(action);
  }
  return failed;
}
