import { FLIGHT_COLORS, type FlightInfo, type LaunchesState, SavedLaunch } from '@fd/shared';
import { useEffect, useRef, useState } from 'react';
import { constellationIdFor } from './constellation';
import type { LaunchApi } from './daemon';
import type { HelpTopic } from './HelpDialog';
import {
  branchFor,
  type ConstellationForm,
  DEFAULT_BRIEF,
  launchTip,
  memberBranch,
  memberTemplatesFrom,
  notStartedNote,
  type Row,
  rowsFromLaunch,
  samePath,
  templatesFrom,
  toggleOwnPrompt,
  uniqueName,
} from './launchForm';
import { flightTitle } from './layout';
import { useBoard } from './store';

/** Permission modes a launch offers. The two that skip prompts entirely are left out on purpose. */
const MODES = [
  { value: '', label: 'Your usual setting' },
  { value: 'manual', label: 'Manual: ask first' },
  { value: 'acceptEdits', label: 'Accept edits' },
  { value: 'auto', label: 'Auto' },
  { value: 'plan', label: 'Plan' },
] as const;

let nextKey = 1;

/**
 * Start flights in several folders at once, with an optional first prompt and Claude options,
 * and save the set as a named launch to start again later (docs/SPEC.md, Launches).
 */
export function LaunchDialog({
  launches,
  initialFolder,
  onLaunched,
  onHelp,
  onClose,
}: {
  launches: LaunchApi;
  /** A folder to start with, when opened from a Recent row. */
  initialFolder?: string | null;
  onLaunched: (flights: FlightInfo[], adding: boolean) => void;
  /** Open the guide at a topic, over this dialog. */
  onHelp: (topic: HelpTopic) => void;
  onClose: () => void;
}) {
  const [saved, setSaved] = useState<LaunchesState>({ launches: [] });
  // Until the saved launches load, saving would replace them with only the new one.
  const [loaded, setLoaded] = useState(false);
  const [current, setCurrent] = useState<string>('');
  const [rows, setRows] = useState<Row[]>([]);
  const [prompt, setPrompt] = useState('');
  const [mode, setMode] = useState('');
  const [model, setModel] = useState('');
  const [addDirs, setAddDirs] = useState<string[]>([]);
  const [saveName, setSaveName] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [recent, setRecent] = useState<string[]>([]);
  // Set while the Constellation switch is on (docs/SPEC.md, Constellation).
  const [constellation, setConstellation] = useState<ConstellationForm | null>(null);
  // One id per constellation launched from this dialog, so launching the ones that failed again
  // adds them to the same constellation.
  const constellationId = useRef<string | null>(null);
  const dialog = useRef<HTMLDivElement>(null);

  useEffect(() => {
    launches.get().then(
      (state) => {
        setSaved(state);
        setLoaded(true);
      },
      (err: unknown) => setError(String(err)),
    );
    // Recent folders are a shortcut; without them, Add folders... still works.
    launches.recent().then(
      (list) => setRecent(list.filter((f) => f.exists).map((f) => f.path)),
      () => {},
    );
    dialog.current?.focus();
  }, [launches]);

  const addPaths = (paths: readonly string[]) => {
    const fresh = paths.filter((p) => !rows.some((r) => samePath(r.repoPath, p)));
    if (constellation && fresh.length > 0 && rows.length + fresh.length > 1) {
      setNote('A constellation works on one repo. Use Add member for another task in it.');
    }
    setRows((old) => {
      const next = [...old];
      for (const repoPath of paths) {
        if (next.some((r) => samePath(r.repoPath, repoPath))) continue;
        if (constellation && next.length > 0) continue;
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
          prompt: null,
        });
      }
      return next;
    });
  };

  // Opened from a Recent row: start with that folder. Only on open, not on every render.
  // biome-ignore lint/correctness/useExhaustiveDependencies: addPaths only sets state
  useEffect(() => {
    if (initialFolder) addPaths([initialFolder]);
  }, [initialFolder]);

  const addFolders = async () => {
    setError(null);
    try {
      addPaths(await launches.pickFolders());
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  };

  const load = (name: string) => {
    setCurrent(name);
    setError(null);
    setNote(null);
    constellationId.current = null;
    const launch = saved.launches.find((l) => l.name === name);
    if (!launch) {
      setConstellation(null);
      setRows([]);
      setPrompt('');
      setMode('');
      setModel('');
      setAddDirs([]);
      setSaveName('');
      return;
    }
    const loaded = rowsFromLaunch(launch, () => nextKey++);
    setRows(loaded.rows);
    setPrompt(loaded.shared.prompt);
    setMode(loaded.shared.mode);
    setModel(loaded.shared.model);
    setAddDirs([...(loaded.shared.addDirs ?? [])]);
    setConstellation(loaded.constellation);
    setSaveName(launch.name);
  };

  // Another member on the constellation's repo, with a task of its own.
  const addMember = () =>
    setRows((old) => {
      const repoPath = old[0]?.repoPath;
      if (repoPath === undefined) return old;
      return [
        ...old,
        {
          key: nextKey++,
          include: true,
          name: uniqueName(
            flightTitle(repoPath),
            old.map((r) => r.name),
          ),
          repoPath,
          color: FLIGHT_COLORS[old.length % FLIGHT_COLORS.length] as string,
          worktree: true,
          branch: '',
          base: '',
          prompt: '',
        },
      ];
    });

  const switchConstellation = (on: boolean) => {
    setNote(null);
    constellationId.current = null;
    setConstellation(on ? { name: '', base: '', brief: DEFAULT_BRIEF } : null);
    // Every member has its own task; off again, the rows go back to the shared prompt.
    setRows((old) =>
      old.map((r) =>
        on
          ? { ...r, prompt: r.prompt ?? '' }
          : { ...r, prompt: r.prompt?.trim() ? r.prompt : null, worktree: false },
      ),
    );
  };

  const update = (key: number, change: Partial<Row>) =>
    setRows((old) => old.map((r) => (r.key === key ? { ...r, ...change } : r)));

  const templates = (which: readonly Row[]) =>
    constellation
      ? memberTemplatesFrom(which, { prompt, mode, model, addDirs }, constellation)
      : templatesFrom(which, { prompt, mode, model, addDirs });

  // Extra folders every flight may use (--add-dir), picked so the paths are absolute.
  const addExtraFolders = async () => {
    setError(null);
    try {
      const picked = await launches.pickFolders();
      setAddDirs((dirs) => [...dirs, ...picked.filter((p) => !dirs.includes(p))]);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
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
      // A constellation already running under this name is joined, not started a second time.
      const flights = useBoard.getState().flights;
      if (constellation && !constellationId.current) {
        constellationId.current = constellationIdFor(constellation.name, flights, () =>
          crypto.randomUUID(),
        );
      }
      const joined =
        constellation !== null &&
        flights.some((f) => f.constellation?.id === constellationId.current);
      const { started, failed } =
        constellation && constellationId.current
          ? await launches.start(t, {
              ref: { id: constellationId.current, name: constellation.name.trim() },
              brief: constellation.brief,
            })
          : await launches.start(t);
      onLaunched(started, joined);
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
      setError(notStartedNote(started.length, failed));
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
    const parsed = SavedLaunch.safeParse({
      name: saveName,
      flights: t,
      ...(constellation
        ? {
            constellation: {
              name: constellation.name.trim(),
              ...(constellation.base.trim() ? { base: constellation.base.trim() } : {}),
              ...(constellation.brief.trim() ? { brief: constellation.brief } : {}),
            },
          }
        : {}),
    });
    if (!parsed.success) {
      setError(
        rows.length === 0
          ? 'Add at least one folder before saving.'
          : (parsed.error.issues[0]?.message ?? 'invalid launch'),
      );
      return;
    }
    if (!loaded) {
      setError('Saved launches did not load, so saving now would replace them. Reopen Launch.');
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
  const recentToAdd = recent.filter((p) => !rows.some((r) => samePath(r.repoPath, p)));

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
          <span className="head-actions">
            <button
              type="button"
              className="help-button"
              aria-label="How launches work"
              title="How launches, worktrees, and constellations work"
              onClick={() => onHelp(constellation ? 'constellations' : 'starting')}
            >
              ?
            </button>
            <button type="button" onClick={onClose}>
              Close
            </button>
          </span>
        </div>

        <section>
          <div className="launch-mode">
            <button
              type="button"
              aria-pressed={constellation === null}
              className={constellation === null ? 'on' : ''}
              title="Each folder becomes its own flight"
              onClick={() => constellation && switchConstellation(false)}
            >
              Flights
            </button>
            <button
              type="button"
              aria-pressed={constellation !== null}
              className={constellation !== null ? 'on' : ''}
              title="Run several flights on one repo at once, each on its own branch in its own worktree. FlightDirector warns when they edit the same files and merges finished ones into a landing branch."
              onClick={() => !constellation && switchConstellation(true)}
            >
              Constellation
            </button>
          </div>
          <p className="launch-tip" aria-live="polite">
            <span>{launchTip(constellation !== null, rows.length)}</span>
            <button
              type="button"
              className="link-button"
              onClick={() => onHelp(constellation ? 'constellations' : 'starting')}
            >
              More in the guide
            </button>
          </p>
          <div className="row">
            <label
              className="launch-pick"
              title="Load a saved launch to start or change it, or start a new one"
            >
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
              <button type="button" title={`Delete the saved launch ${current}`} onClick={remove}>
                Delete
              </button>
            )}
            {/* A constellation has one repo: once it is chosen, members are added instead. */}
            {!(constellation && rows.length > 0) && (
              <button
                type="button"
                title={
                  constellation
                    ? 'Pick the git repo every member works in'
                    : 'Pick one or more folders; each becomes a flight'
                }
                onClick={addFolders}
              >
                {constellation ? 'Add repo...' : 'Add folders...'}
              </button>
            )}
            {constellation && rows.length > 0 && (
              <button
                type="button"
                title="Add another member on this repo, with its own task, branch, and worktree"
                onClick={addMember}
              >
                Add member
              </button>
            )}
          </div>

          {recentToAdd.length > 0 && !(constellation && rows.length > 0) && (
            <div className="launch-recent">
              <span className="muted">Recent</span>
              {recentToAdd.map((p) => (
                <button key={p} type="button" title={`Add ${p}`} onClick={() => addPaths([p])}>
                  {flightTitle(p)}
                </button>
              ))}
            </div>
          )}

          {rows.length > 0 && (
            <ul className="launch-rows">
              {rows.map((r) => (
                <li key={r.key}>
                  <input
                    type="checkbox"
                    checked={r.include}
                    aria-label={`Launch ${r.name}`}
                    title="Start this one when you press Launch"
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
                    title={
                      constellation
                        ? "The member's name: shown on the board and to the other members, and part of its default branch"
                        : 'The flight name shown on the board, its tab, and toasts'
                    }
                    onChange={(e) => update(r.key, { name: e.target.value })}
                  />
                  <span className="launch-path" title={r.repoPath}>
                    {r.repoPath}
                  </span>
                  {!constellation && (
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
                  )}
                  {!constellation && (
                    <button
                      type="button"
                      className={`launch-own ${r.prompt !== null ? 'on' : ''}`}
                      aria-pressed={r.prompt !== null}
                      title="Give this flight its own first prompt instead of the shared one"
                      onClick={() => update(r.key, toggleOwnPrompt(r))}
                    >
                      Prompt
                    </button>
                  )}
                  <button
                    type="button"
                    className="remove"
                    aria-label={`Remove ${r.name}`}
                    title="Take this row out of the launch"
                    onClick={() => setRows((old) => old.filter((x) => x.key !== r.key))}
                  >
                    x
                  </button>
                  {constellation && (
                    <div className="launch-wt-fields">
                      <label title="The branch this member commits to, created from the base branch. Leave it empty for the default shown.">
                        Branch
                        <input
                          value={r.branch}
                          placeholder={memberBranch(constellation.name, r.name)}
                          onChange={(e) => update(r.key, { branch: e.target.value })}
                        />
                      </label>
                    </div>
                  )}
                  {constellation && (
                    <label
                      className="launch-own-prompt"
                      title="Sent to this member after the brief. Say what it should do and which files are its own; the clearer the split between members, the fewer conflicts. The other members can read it on their board."
                    >
                      <span>{r.name}'s task</span>
                      <textarea
                        rows={2}
                        value={r.prompt ?? ''}
                        placeholder="What this member works on, and which files are its own."
                        onChange={(e) => update(r.key, { prompt: e.target.value })}
                      />
                    </label>
                  )}
                  {!constellation && r.worktree && (
                    <div className="launch-wt-fields">
                      <label title="The worktree's branch: a new one is created, an existing one is checked out">
                        Branch
                        <input
                          value={r.branch}
                          onChange={(e) => update(r.key, { branch: e.target.value })}
                        />
                      </label>
                      <label title="Where a new branch starts: a branch, tag, or commit. Empty means the repo's current commit (HEAD).">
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
                  {!constellation && r.prompt !== null && (
                    <label className="launch-own-prompt">
                      <span>{r.name}'s first prompt (instead of the shared one)</span>
                      <textarea
                        rows={2}
                        value={r.prompt}
                        onChange={(e) => update(r.key, { prompt: e.target.value })}
                      />
                    </label>
                  )}
                </li>
              ))}
            </ul>
          )}
        </section>

        <section>
          {constellation ? (
            <>
              <div className="row">
                <label
                  className="launch-field"
                  title="Names the group in the sidebar and its branches: constellation/<name>/<member>, and the landing branch finished members merge into"
                >
                  <span>Constellation name</span>
                  <input
                    value={constellation.name}
                    placeholder="For example: Checkout rework"
                    onChange={(e) => setConstellation({ ...constellation, name: e.target.value })}
                  />
                </label>
                <label
                  className="launch-field"
                  title="Every member's branch starts here, and conflicts are checked against it. It is never changed: merges go to the landing branch."
                >
                  <span>Base branch</span>
                  <input
                    value={constellation.base}
                    placeholder="The branch the repo has checked out"
                    onChange={(e) => setConstellation({ ...constellation, base: e.target.value })}
                  />
                </label>
              </div>
              <label
                className="launch-field"
                title="Shared instructions every member gets first. Keep the part about committing: conflict checks and merges only see committed work."
              >
                <span>Brief for every member</span>
                <textarea
                  rows={3}
                  value={constellation.brief}
                  onChange={(e) => setConstellation({ ...constellation, brief: e.target.value })}
                />
              </label>
            </>
          ) : (
            <label
              className="launch-field"
              title="Typed into each flight once Claude is ready, as if you had typed it. A flight with its own Prompt gets that instead. Leave it empty to start with a blank prompt."
            >
              <span>First prompt (optional)</span>
              <textarea
                rows={3}
                value={prompt}
                placeholder="For example: Run the tests and fix what fails."
                onChange={(e) => setPrompt(e.target.value)}
              />
            </label>
          )}
          <div className="row">
            <label
              className="launch-field"
              title="How much Claude may do without asking (claude --permission-mode). Your usual setting uses your Claude Code settings."
            >
              <span>Permission mode</span>
              <select value={mode} onChange={(e) => setMode(e.target.value)}>
                {MODES.map((m) => (
                  <option key={m.value} value={m.value}>
                    {m.label}
                  </option>
                ))}
              </select>
            </label>
            <label
              className="launch-field"
              title="The model for every flight in this launch (claude --model). Empty uses your default."
            >
              <span>Model (optional)</span>
              <input
                value={model}
                placeholder="opus, sonnet, ..."
                onChange={(e) => setModel(e.target.value)}
              />
            </label>
          </div>
          <div
            className="launch-field"
            title="Folders outside the flight's own that Claude may read and edit too (claude --add-dir)"
          >
            <span>Extra folders (optional)</span>
            {addDirs.map((dir) => (
              <div className="row" key={dir}>
                <span className="launch-path" title={dir}>
                  {dir}
                </span>
                <button
                  type="button"
                  aria-label={`Remove ${dir}`}
                  title="Stop giving Claude this folder"
                  onClick={() => setAddDirs((dirs) => dirs.filter((d) => d !== dir))}
                >
                  Remove
                </button>
              </div>
            ))}
            <div className="row">
              <button
                type="button"
                title="Pick folders Claude may use besides the flight's own"
                onClick={() => void addExtraFolders()}
              >
                Add folders...
              </button>
            </div>
          </div>
        </section>

        <section>
          <div className="row">
            <input
              className="launch-save-name"
              value={saveName}
              placeholder="Name to save as"
              aria-label="Launch name"
              title="Saved launches appear under Launch in the sidebar, one click to start"
              onChange={(e) => setSaveName(e.target.value)}
            />
            <button
              type="button"
              title="Keep these rows and options under this name, to start again in one click"
              onClick={save}
              disabled={!saveName.trim()}
            >
              Save launch
            </button>
            <span className="spacer" />
            <button
              type="button"
              className="primary"
              disabled={busy || included === 0}
              onClick={launch}
              title="Start the ticked flights (Ctrl+Enter)"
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
