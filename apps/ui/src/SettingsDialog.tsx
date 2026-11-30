import { type Settings, UpdateStatus } from '@fd/shared';
import { useState } from 'react';
import markUrl from '../../../docs/brand/mark.svg';
import { useBoard } from './store';
import { relativeTime } from './time';

/** A small settings area: version, updates, and a way into the hotkeys. */
export function SettingsDialog({
  onClose,
  onHotkeys,
  onSaveSettings,
}: {
  onClose: () => void;
  onHotkeys: () => void;
  onSaveSettings: (settings: Settings) => void;
}) {
  const update = useBoard((s) => s.update);
  const settings = useBoard((s) => s.settings);
  const setWorktreeRoot = (worktreeRoot: string | undefined) => {
    const { worktreeRoot: _old, ...rest } = settings;
    onSaveSettings(worktreeRoot ? { ...rest, worktreeRoot } : rest);
  };
  const chooseWorktreeRoot = async () => {
    const picked = await window.fd.pickFolder();
    if (typeof picked === 'string') setWorktreeRoot(picked);
  };
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);

  const refresh = async (call: () => Promise<unknown>) => {
    setBusy(true);
    setMessage(null);
    try {
      const parsed = UpdateStatus.safeParse(await call());
      if (parsed.success) useBoard.setState({ update: parsed.data });
    } finally {
      setBusy(false);
    }
  };

  const install = async () => {
    setBusy(true);
    setMessage(null);
    const result = await window.fd.installUpdate();
    // On success the app quits; a string is why it did not.
    if (typeof result === 'string' && result !== 'cancelled') setMessage(result);
    setBusy(false);
  };

  return (
    // biome-ignore lint/a11y/noStaticElementInteractions: clicking the dimmed backdrop closes the dialog; the Close button does the same
    // biome-ignore lint/a11y/useKeyWithClickEvents: the Close button is the keyboard path
    <div className="switcher-backdrop" onClick={onClose}>
      <div
        className="settings"
        role="dialog"
        aria-label="Settings"
        onClick={(e) => e.stopPropagation()}
        onKeyDown={(e) => {
          if (e.key === 'Escape') onClose();
        }}
      >
        <div className="hotkeys-head">
          <span>Settings</span>
          <button type="button" onClick={onClose}>
            Close
          </button>
        </div>

        <div className="settings-brand">
          <img src={markUrl} alt="" />
          <div>
            <div className="wordmark">FLIGHT DIRECTOR</div>
            <div className="version">Version {update?.current ?? '...'}</div>
          </div>
        </div>

        <section>
          <h3>Updates</h3>
          {update && !update.canInstall && (
            <p className="muted">Running from the repo; updates apply to the installed app.</p>
          )}
          {update?.available ? (
            <div className="update-ready">
              <span>
                Version <strong>{update.available.version}</strong> is ready, built{' '}
                {relativeTime(Date.parse(update.available.builtAt))}.
              </span>
              <button
                type="button"
                className="primary"
                disabled={busy || !update.canInstall}
                onClick={install}
              >
                Restart to update
              </button>
            </div>
          ) : (
            <p className="muted">{update?.error ?? 'Up to date.'}</p>
          )}
          <p className="muted source" title={update?.source ?? undefined}>
            Builds from: {update?.source ?? 'no folder chosen'}
          </p>
          <div className="row">
            <button
              type="button"
              disabled={busy}
              onClick={() => refresh(window.fd.getUpdateStatus)}
            >
              Check now
            </button>
            <button
              type="button"
              disabled={busy}
              onClick={() => refresh(window.fd.chooseUpdateSource)}
            >
              Change folder
            </button>
          </div>
          {message && <p className="error">{message}</p>}
        </section>

        <section>
          <h3>Worktrees</h3>
          <p className="muted source" title={settings.worktreeRoot}>
            {settings.worktreeRoot
              ? `Launch worktrees go in ${settings.worktreeRoot}`
              : 'Launch worktrees go in a .flights folder beside each repo.'}
          </p>
          <div className="row">
            <button type="button" onClick={chooseWorktreeRoot}>
              Choose folder
            </button>
            {settings.worktreeRoot && (
              <button type="button" onClick={() => setWorktreeRoot(undefined)}>
                Beside each repo
              </button>
            )}
          </div>
        </section>

        <section>
          <h3>Hotkeys</h3>
          <div className="row">
            <button type="button" onClick={onHotkeys}>
              Change hotkeys
            </button>
          </div>
        </section>
      </div>
    </div>
  );
}
