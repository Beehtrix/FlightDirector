import { useState } from 'react';
import { flightLabel } from './layout';
import { useBoard } from './store';

/** Previous flights to resume, shown until they are all resumed or dismissed. */
export function ResumeBanner({
  onResumeAll,
  onResume,
  onDismiss,
  onDismissOne,
}: {
  onResumeAll: () => Promise<void>;
  onResume: (id: string) => Promise<void>;
  onDismiss: () => Promise<void>;
  onDismissOne: (id: string) => Promise<void>;
}) {
  const records = useBoard((s) => s.resumable);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  if (records.length === 0) return null;

  const run = async (action: () => Promise<void>) => {
    setBusy(true);
    setError(null);
    try {
      await action();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };
  const n = records.length;

  return (
    <section className="resume" aria-label="Resume previous flights">
      <div className="resume-head">
        <span>
          {n} flight{n === 1 ? ' was' : 's were'} running when FlightDirector last closed.
        </span>
        <button
          type="button"
          className="primary"
          disabled={busy || records.every((r) => r.folderGone)}
          title="Start every flight below again, each with its conversation"
          onClick={() => run(onResumeAll)}
        >
          Resume all
        </button>
        <button
          type="button"
          disabled={busy}
          title="Do not offer any of these flights again"
          onClick={() => run(onDismiss)}
        >
          Dismiss all
        </button>
      </div>
      <ul>
        {records.map((r) => (
          <li key={r.id} title={r.cwd}>
            <span className="name">{flightLabel(r)}</span>
            <span className="path">{r.cwd}</span>
            {r.folderGone ? (
              <span
                className="gone"
                title="This flight's folder no longer exists, so it cannot start"
              >
                folder is gone
              </span>
            ) : (
              <button
                type="button"
                disabled={busy}
                title="Start this flight again with its conversation"
                onClick={() => run(() => onResume(r.id))}
              >
                Resume
              </button>
            )}
            <button
              type="button"
              disabled={busy}
              title="Do not offer this flight again"
              onClick={() => run(() => onDismissOne(r.id))}
            >
              Dismiss
            </button>
          </li>
        ))}
      </ul>
      {error && <p className="error">{error}</p>}
    </section>
  );
}
