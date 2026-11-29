import {
  FLIGHT_COLORS,
  type FlightInfo,
  FlightTemplate,
  type LaunchesState,
  SavedLaunch,
} from '@fd/shared';
import { useEffect, useRef, useState } from 'react';
import type { LaunchApi } from './daemon';
import { flightTitle } from './layout';

/** Permission modes a launch offers. The two that skip prompts entirely are left out on purpose. */
const MODES = [
  { value: '', label: 'Your usual setting' },
  { value: 'manual', label: 'Manual: ask first' },
  { value: 'acceptEdits', label: 'Accept edits' },
  { value: 'auto', label: 'Auto' },
  { value: 'plan', label: 'Plan' },
] as const;

interface Row {
  key: number;
  include: boolean;
  name: string;
  repoPath: string;
  color: string;
  /** Run in its own git worktree on `branch`, created from `base` (empty means HEAD). */
  worktree: boolean;
  branch: string;
  base: string;
}

/** A default branch for a flight's worktree: flight/<name as a branch-safe slug>. */
function branchFor(name: string): string {
  const slug = name
    .toLowerCase()
    .replace(/[^a-z0-9._-]+/g, '-')
    .replace(/^[-.]+|[-.]+$/g, '');
  return `flight/${slug || 'work'}`;
}

let nextKey = 1;

/** A name not already used in `taken` (case-insensitive): the folder name, then "name 2", ... */
function uniqueName(base: string, taken: readonly string[]): string {
  const used = new Set(taken.map((t) => t.toLowerCase()));
  if (!used.has(base.toLowerCase())) return base;
  for (let n = 2; ; n++) if (!used.has(`${base} ${n}`.toLowerCase())) return `${base} ${n}`;
}

/** The shared options as claude flags (all on the daemon's allowlist). */
function argsFor(mode: string, model: string): string[] {
  return [
    ...(mode ? ['--permission-mode', mode] : []),
    ...(model.trim() ? ['--model', model.trim()] : []),
  ];
}

function flagValue(args: readonly string[] | undefined, flag: string): string {
  const i = args?.indexOf(flag) ?? -1;
  return i >= 0 ? (args?.[i + 1] ?? '') : '';
}

/**
 * Start flights in several folders at once, with an optional first prompt and Claude options,
 * and save the set as a named launch to start again later (docs/SPEC.md, Launches).
 */
export function LaunchDialog({
  launches,
  onLaunched,
  onClose,
}: {
  launches: LaunchApi;
  onLaunched: (flights: FlightInfo[]) => void;
  onClose: () => void;
}) {
  const [saved, setSaved] = useState<LaunchesState>({ launches: [] });
  const [current, setCurrent] = useState<string>('');
  const [rows, setRows] = useState<Row[]>([]);
  const [prompt, setPrompt] = useState('');
  const [mode, setMode] = useState('');
  const [model, setModel] = useState('');
  const [saveName, setSaveName] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const dialog = useRef<HTMLDivElement>(null);

  useEffect(() => {
    launches.get().then(setSaved, (err: unknown) => setError(String(err)));
    dialog.current?.focus();
  }, [launches]);

  const addFolders = async () => {
    setError(null);
    try {
      const paths = await launches.pickFolders();
      setRows((old) => {
        const next = [...old];
        for (const repoPath of paths) {
          if (next.some((r) => r.repoPath.toLowerCase() === repoPath.toLowerCase())) continue;
          next.push({
            key: nextKey++,
            include: true,
            name: uniqueName(
              flightTitle(repoPath),
              next.map((r) => r.name),
            ),
            repoPath,
            color: FLIGHT_COLORS[next.length % FLIGHT_COLORS.length] as string,
            worktree: false,
            branch: '',
            base: '',
          });
        }
        return next;
      });
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  };

  const load = (name: string) => {
    setCurrent(name);
    setError(null);
    setNote(null);
    const launch = saved.launches.find((l) => l.name === name);
    if (!launch) {
      setRows([]);
      setPrompt('');
      setMode('');
      setModel('');
      setSaveName('');
      return;
    }
    setRows(
      launch.flights.map((t, i) => ({
        key: nextKey++,
        include: true,
        name: t.name,
        repoPath: t.repoPath,
        color: t.color ?? (FLIGHT_COLORS[i % FLIGHT_COLORS.length] as string),
        worktree: t.worktree !== undefined,
        branch: t.worktree?.branch ?? '',
        base: t.worktree?.base ?? '',
      })),
    );
    const first = launch.flights[0];
    setPrompt(first?.prompt ?? '');
    setMode(flagValue(first?.claudeArgs, '--permission-mode'));
    setModel(flagValue(first?.claudeArgs, '--model'));
    setSaveName(launch.name);
  };

  const update = (key: number, change: Partial<Row>) =>
    setRows((old) => old.map((r) => (r.key === key ? { ...r, ...change } : r)));

  /** Templates for these rows, or an error message. */
  const templates = (which: readonly Row[]): FlightTemplate[] | string => {
    const names = which.map((r) => r.name.trim().toLowerCase());
    if (new Set(names).size !== names.length) return 'Each flight needs its own name.';
    const args = argsFor(mode, model);
    const out: FlightTemplate[] = [];
    for (const r of which) {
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
  };

  const launch = async () => {
    setError(null);
    const chosen = rows.filter((r) => r.include);
    if (chosen.length === 0) {
      setError('Add a folder, or tick at least one flight.');
      return;
    }
    const t = templates(chosen);
    if (typeof t === 'string') {
      setError(t);
      return;
    }
    setBusy(true);
    try {
      const { started, failed } = await launches.start(t);
      onLaunched(started);
      if (failed.length === 0) {
        onClose();
        return;
      }
      // Keep the dialog for the ones that failed, unticking the ones that started so launching
      // again does not start them twice.
      const startedNames = new Set(started.map((f) => f.name?.toLowerCase()));
      setRows((old) =>
        old.map((r) =>
          startedNames.has(r.name.trim().toLowerCase()) ? { ...r, include: false } : r,
        ),
      );
      setError(
        `${started.length} started. Not started: ${failed.map((f) => `${f.name} (${f.error})`).join('; ')}`,
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  const save = async () => {
    setError(null);
    setNote(null);
    const t = templates(rows);
    if (typeof t === 'string') {
      setError(t);
      return;
    }
    const parsed = SavedLaunch.safeParse({ name: saveName, flights: t });
    if (!parsed.success) {
      setError(
        rows.length === 0
          ? 'Add at least one folder before saving.'
          : (parsed.error.issues[0]?.message ?? 'invalid launch'),
      );
      return;
    }
    const others = saved.launches.filter(
      (l) => l.name.toLowerCase() !== parsed.data.name.toLowerCase(),
    );
    const next = {
      launches: [...others, parsed.data].sort((a, b) => a.name.localeCompare(b.name)),
    };
    try {
      await launches.put(next);
      setSaved(next);
      setCurrent(parsed.data.name);
      setNote(`Saved "${parsed.data.name}".`);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  };

  const remove = async () => {
    if (!current || !window.confirm(`Delete the saved launch "${current}"?`)) return;
    const next = { launches: saved.launches.filter((l) => l.name !== current) };
    try {
      await launches.put(next);
      setSaved(next);
      load('');
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  };

  const included = rows.filter((r) => r.include).length;

  return (
    // biome-ignore lint/a11y/noStaticElementInteractions: clicking the dimmed backdrop closes the dialog; the Close button does the same
    // biome-ignore lint/a11y/useKeyWithClickEvents: the Close button is the keyboard path
    <div className="switcher-backdrop" onClick={onClose}>
      <div
        ref={dialog}
        tabIndex={-1}
        className="settings launch"
        role="dialog"
        aria-label="Launch"
        onClick={(e) => e.stopPropagation()}
        onKeyDown={(e) => {
          if (e.key === 'Escape') onClose();
          if (e.key === 'Enter' && e.ctrlKey && !busy) void launch();
        }}
      >
        <div className="hotkeys-head">
          <span>Launch</span>
          <button type="button" onClick={onClose}>
            Close
          </button>
        </div>

        <section>
          <div className="row">
            <label className="launch-pick">
              <span className="sr-only">Saved launch</span>
              <select value={current} onChange={(e) => load(e.target.value)}>
                <option value="">New launch</option>
                {saved.launches.map((l) => (
                  <option key={l.name} value={l.name}>
                    {l.name} ({l.flights.length})
                  </option>
                ))}
              </select>
            </label>
            {current && (
              <button type="button" onClick={remove}>
                Delete
              </button>
            )}
            <button type="button" onClick={addFolders}>
              Add folders...
            </button>
          </div>

          {rows.length === 0 ? (
            <p className="muted">Add one or more folders. Each one becomes a flight.</p>
          ) : (
            <ul className="launch-rows">
              {rows.map((r) => (
                <li key={r.key}>
                  <input
                    type="checkbox"
                    checked={r.include}
                    aria-label={`Launch ${r.name}`}
                    onChange={(e) => update(r.key, { include: e.target.checked })}
                  />
                  <button
                    type="button"
                    className="swatch"
                    style={{ background: r.color }}
                    title="Accent color (click for the next one)"
                    aria-label={`Accent color for ${r.name}`}
                    onClick={() => {
                      const i = FLIGHT_COLORS.indexOf(r.color as (typeof FLIGHT_COLORS)[number]);
                      update(r.key, {
                        color: FLIGHT_COLORS[(i + 1) % FLIGHT_COLORS.length] as string,
                      });
                    }}
                  />
                  <input
                    className="launch-name"
                    value={r.name}
                    aria-label="Flight name"
                    onChange={(e) => update(r.key, { name: e.target.value })}
                  />
                  <span className="launch-path" title={r.repoPath}>
                    {r.repoPath}
                  </span>
                  <label className="launch-wt" title="Run this flight in its own git worktree">
                    <input
                      type="checkbox"
                      checked={r.worktree}
                      onChange={(e) =>
                        update(r.key, {
                          worktree: e.target.checked,
                          branch: r.branch || branchFor(r.name),
                        })
                      }
                    />
                    Worktree
                  </label>
                  <button
                    type="button"
                    className="remove"
                    aria-label={`Remove ${r.name}`}
                    title="Remove"
                    onClick={() => setRows((old) => old.filter((x) => x.key !== r.key))}
                  >
                    x
                  </button>
                  {r.worktree && (
                    <div className="launch-wt-fields">
                      <label>
                        Branch
                        <input
                          value={r.branch}
                          onChange={(e) => update(r.key, { branch: e.target.value })}
                        />
                      </label>
                      <label>
                        From
                        <input
                          value={r.base}
                          placeholder="HEAD"
                          onChange={(e) => update(r.key, { base: e.target.value })}
                        />
                      </label>
                      <span className="muted">
                        A new branch starts from here; an existing branch is checked out.
                      </span>
                    </div>
                  )}
                </li>
              ))}
            </ul>
          )}
        </section>

        <section>
          <label className="launch-field">
            <span>First prompt (optional, sent to every flight once Claude is ready)</span>
            <textarea
              rows={3}
              value={prompt}
              placeholder="For example: Run the tests and fix what fails."
              onChange={(e) => setPrompt(e.target.value)}
            />
          </label>
          <div className="row">
            <label className="launch-field">
              <span>Permission mode</span>
              <select value={mode} onChange={(e) => setMode(e.target.value)}>
                {MODES.map((m) => (
                  <option key={m.value} value={m.value}>
                    {m.label}
                  </option>
                ))}
              </select>
            </label>
            <label className="launch-field">
              <span>Model (optional)</span>
              <input
                value={model}
                placeholder="opus, sonnet, ..."
                onChange={(e) => setModel(e.target.value)}
              />
            </label>
          </div>
        </section>

        <section>
          <div className="row">
            <input
              className="launch-save-name"
              value={saveName}
              placeholder="Name to save as"
              aria-label="Launch name"
              onChange={(e) => setSaveName(e.target.value)}
            />
            <button type="button" onClick={save} disabled={!saveName.trim()}>
              Save launch
            </button>
            <span className="spacer" />
            <button
              type="button"
              className="primary"
              disabled={busy || included === 0}
              onClick={launch}
              title="Ctrl+Enter"
            >
              {busy ? 'Launching...' : `Launch ${included || ''}`.trim()}
            </button>
          </div>
          {error && <p className="error">{error}</p>}
          {note && <p className="muted">{note}</p>}
        </section>
      </div>
    </div>
  );
}
