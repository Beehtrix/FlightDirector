import { type AssistantLogEntry, errorText } from '@fd/shared';
import { useState } from 'react';

/**
 * Settings, Assistant: its level (docs/SPEC.md, Assistant). Limited is the default. Full lets it
 * act as the user, so turning it on takes a confirm that spells out the risk and a tick before
 * its button works. Only the user changes the level, here: the Assistant has no tool for it. The
 * controls are marked as protected, which window control (docs/SPEC.md, Assistant) refuses.
 */
export function AssistantLevelSettings({
  level,
  onLevel,
  readLog,
}: {
  /** The level the daemon holds, which is what the Assistant goes by. */
  level: 'limited' | 'full';
  /** Set the level; `full` only ever from the confirm below. */
  onLevel: (level: 'limited' | 'full') => void;
  /** The newest lines of the Assistant log, oldest first. */
  readLog: () => Promise<AssistantLogEntry[]>;
}) {
  const full = level === 'full';
  const [confirming, setConfirming] = useState(false);
  const [understood, setUnderstood] = useState(false);
  const [log, setLog] = useState<AssistantLogEntry[] | null>(null);
  const [logError, setLogError] = useState<string | null>(null);
  const cancel = () => {
    setConfirming(false);
    setUnderstood(false);
  };
  const showLog = () => {
    setLogError(null);
    readLog().then(
      (lines) => setLog([...lines].reverse()),
      (err: unknown) => setLogError(errorText(err)),
    );
  };
  return (
    <div className="assistant-level" data-assistant-protected>
      <h4>What it may do</h4>
      <label
        className="row"
        title="It asks you before anything past its limits, and cannot answer a permission, approve a plan, or change a setting."
      >
        <input
          type="radio"
          name="assistant-level"
          checked={!full && !confirming}
          onChange={() => {
            cancel();
            if (full) onLevel('limited');
          }}
        />
        Limited: it asks me first
      </label>
      <label
        className="row"
        title="It acts with your authority in the app. Read the warning before you turn it on."
      >
        <input
          type="radio"
          name="assistant-level"
          checked={full || confirming}
          onChange={() => {
            if (!full) setConfirming(true);
          }}
        />
        Full: let the Assistant act as me
      </label>
      {full && (
        <p className="assistant-full-on" role="status">
          Full is on. The Assistant answers permission cards, approves plans, lands and abandons
          missions, closes flights, removes worktrees, and changes settings without asking you.
          Choose Limited to turn it off; that applies from its next action.
        </p>
      )}
      {confirming && (
        <div
          className="assistant-full-confirm"
          role="alertdialog"
          aria-label="Let the Assistant act as me"
        >
          <p>
            <strong>This is dangerous. Read it before you turn it on.</strong>
          </p>
          <p>
            In Full the Assistant acts with your authority in FlightDirector, in every repo the app
            can reach. It can allow any flight's permission prompt (so a flight can run any
            command), approve a mission's plan, land a mission on your branch, abandon a mission,
            close flights, remove worktrees, and change settings, all without asking you.
          </p>
          <p>
            Anything the Assistant reads can steer it: a README, an issue, a flight's output, a web
            page. Text written by someone else could talk it into approving or deleting something
            you would not. It stays on until you choose Limited, and each time FlightDirector starts
            it asks you once whether to keep it. Everything it does is in the Assistant log below.
          </p>
          <label className="row">
            <input
              type="checkbox"
              checked={understood}
              onChange={(e) => setUnderstood(e.target.checked)}
            />
            I understand, and I want the Assistant to act as me
          </label>
          <div className="row">
            <button
              type="button"
              disabled={!understood}
              title="Turn Full on. It stays on until you choose Limited."
              onClick={() => {
                cancel();
                onLevel('full');
              }}
            >
              Let the Assistant act as me
            </button>
            <button type="button" className="primary" onClick={cancel}>
              Cancel
            </button>
          </div>
        </div>
      )}
      <h4>The Assistant log</h4>
      <p className="muted">
        Everything the Assistant did in the app, with the prompts it typed, newest first. It is kept
        on this machine (assistant-log.jsonl in FlightDirector's data folder) and is not part of
        Copy diagnostics.
      </p>
      <button type="button" title="Read the newest 200 lines of the log" onClick={showLog}>
        {log ? 'Read again' : 'Show the log'}
      </button>
      {logError && <p className="error">{logError}</p>}
      {log &&
        (log.length === 0 ? (
          <p className="muted">Nothing yet.</p>
        ) : (
          <ol className="assistant-log" aria-label="The Assistant log, newest first">
            {log.map((line, i) => (
              // biome-ignore lint/suspicious/noArrayIndexKey: lines have no id and the list is replaced whole
              <li key={`${line.at}:${i}`}>
                <time dateTime={new Date(line.at).toISOString()}>
                  {new Date(line.at).toLocaleString()}
                </time>{' '}
                <code>{line.tool}</code> {line.text}
                {line.outcome && <span className="assistant-log-outcome"> ({line.outcome})</span>}
              </li>
            ))}
          </ol>
        ))}
    </div>
  );
}
