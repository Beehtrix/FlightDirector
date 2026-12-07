import {
  bindingFromEvent,
  bindingProblem,
  DEFAULT_HOTKEYS,
  GLOBAL_ACTIONS,
  HOTKEY_LABELS,
  HotkeyAction,
  resolveHotkeys,
  type Settings,
} from '@fd/shared';
import { useEffect, useState } from 'react';
import { useDialogFocus } from './dialogFocus';
import { useBoard } from './store';

/** Change, reset, and check hotkeys. Saved by the daemon; global ones go to Electron main. */
export function HotkeysDialog({
  saveSettings,
  onClose,
}: {
  saveSettings: (settings: Settings) => Promise<void>;
  onClose: () => void;
}) {
  const settings = useBoard((s) => s.settings);
  const unavailable = useBoard((s) => s.unavailableHotkeys);
  const hotkeys = resolveHotkeys(settings);
  const [recording, setRecording] = useState<HotkeyAction | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const dialog = useDialogFocus<HTMLDivElement>();

  const setBinding = (action: HotkeyAction, binding: string | null) => {
    const next = { ...settings.hotkeys };
    if (binding === null || binding === DEFAULT_HOTKEYS[action]) delete next[action];
    else next[action] = binding;
    saveSettings({ ...settings, hotkeys: next }).catch((err: unknown) =>
      setProblem(err instanceof Error ? err.message : String(err)),
    );
  };

  // While recording, the next key press becomes the binding; Esc cancels. The board's own hotkey
  // handler stands down meanwhile (recordingHotkey).
  useEffect(() => {
    useBoard.setState({ recordingHotkey: recording !== null });
    if (!recording) return;
    const onKey = (e: KeyboardEvent) => {
      e.preventDefault();
      e.stopPropagation();
      if (e.code === 'Escape') {
        setRecording(null);
        return;
      }
      const binding = bindingFromEvent(e);
      if (!binding) return; // a lone modifier: keep waiting
      const why = bindingProblem(binding);
      const taken = HotkeyAction.options.find((a) => a !== recording && hotkeys[a] === binding);
      if (why) setProblem(why);
      else if (taken) setProblem(`${binding} is already used for: ${HOTKEY_LABELS[taken]}.`);
      else {
        setProblem(null);
        setBinding(recording, binding);
      }
      setRecording(null);
    };
    window.addEventListener('keydown', onKey, true);
    return () => {
      window.removeEventListener('keydown', onKey, true);
      useBoard.setState({ recordingHotkey: false });
    };
  });

  return (
    // biome-ignore lint/a11y/noStaticElementInteractions: clicking the dimmed backdrop closes the dialog; the Close button does the same
    // biome-ignore lint/a11y/useKeyWithClickEvents: the Close button is the keyboard path
    <div className="switcher-backdrop" onClick={onClose}>
      <div
        ref={dialog}
        tabIndex={-1}
        className="hotkeys"
        role="dialog"
        aria-modal="true"
        aria-label="Hotkeys"
        onClick={(e) => e.stopPropagation()}
        onKeyDown={(e) => {
          if (e.key === 'Escape' && !recording) onClose();
        }}
      >
        <div className="hotkeys-head">
          <span>Hotkeys</span>
          <button type="button" onClick={onClose}>
            Close
          </button>
        </div>
        <table>
          <tbody>
            {HotkeyAction.options.map((action) => (
              <tr key={action}>
                <td>{HOTKEY_LABELS[action]}</td>
                <td className="binding">
                  {recording === action ? (
                    <span className="recording">Press keys... (Esc to cancel)</span>
                  ) : (
                    <kbd>{hotkeys[action]}</kbd>
                  )}
                  {GLOBAL_ACTIONS.includes(action) && unavailable.includes(action) && (
                    <div className="error">Taken by another app; not active.</div>
                  )}
                </td>
                <td className="actions">
                  <button
                    type="button"
                    title="Then press the new key combination; Esc cancels"
                    onClick={() => setRecording(action)}
                  >
                    Change
                  </button>
                  {settings.hotkeys?.[action] && (
                    <button
                      type="button"
                      title={`Go back to ${DEFAULT_HOTKEYS[action]}`}
                      onClick={() => setBinding(action, null)}
                    >
                      Default
                    </button>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        {problem && <p className="error hotkeys-problem">{problem}</p>}
        <p className="hotkeys-note">
          Keys with one modifier, like Ctrl+K or Ctrl+R, always go to the terminal.
        </p>
      </div>
    </div>
  );
}
