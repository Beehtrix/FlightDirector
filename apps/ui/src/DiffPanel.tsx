import { type DiffResponse, type DiffSpec, type FileText, terminalFontSize } from '@fd/shared';
import { useEffect, useRef, useState } from 'react';
import type { GitApi } from './GitPanel';
import { useLiveTick } from './liveTick';
import { languageFor, monaco } from './monaco';
import { useBoard } from './store';

export interface DiffParams {
  flightId: string;
  spec: DiffSpec;
}

function why(side: FileText): string | null {
  if ('binary' in side) return 'binary file';
  if ('tooLarge' in side) return 'file too large to show';
  return null;
}

/**
 * A read-only Monaco diff of one file. Working tree diffs follow the repo as it changes, while
 * the tab is shown; a hidden tab catches up once it is shown again.
 */
export default function DiffPanel({
  git,
  params,
  visible,
  onEdit,
  refreshKey,
}: {
  git: GitApi;
  params: DiffParams;
  visible: boolean;
  /** Open this file in the editor; only for a file in the working tree. */
  onEdit?: () => void;
  /**
   * What says the diff changed, in place of every repo change: a branch diff (base..HEAD) changes
   * only with HEAD, so Review passes HEAD's commit for it.
   */
  refreshKey?: string;
}) {
  const host = useRef<HTMLDivElement>(null);
  const editor = useRef<monaco.editor.IStandaloneDiffEditor | null>(null);
  const tick = useLiveTick(params.flightId);
  const [diff, setDiff] = useState<DiffResponse | null>(null);
  const [error, setError] = useState<string | null>(null);
  /** The repo change the diff was last fetched for, so it is not fetched again until the next. */
  const fetchedAt = useRef<number | string | null>(null);
  // Bumped by Try again. A commit's diff is asked for once, so a failed read needs it.
  const [attempt, setAttempt] = useState(0);

  // A commit never changes; staged and working tree diffs refetch when the repo changes.
  const refresh = params.spec.kind === 'commit' ? 0 : (refreshKey ?? tick);
  // biome-ignore lint/correctness/useExhaustiveDependencies: attempt only triggers another read
  useEffect(() => {
    if (!visible || fetchedAt.current === refresh) return;
    let cancelled = false;
    git.diff(params.flightId, params.spec).then(
      (d) => {
        if (cancelled) return;
        fetchedAt.current = refresh;
        setDiff(d);
        setError(null);
      },
      (err: unknown) => !cancelled && setError(err instanceof Error ? err.message : String(err)),
    );
    return () => {
      cancelled = true;
    };
  }, [git, params.flightId, params.spec, refresh, visible, attempt]);

  useEffect(() => {
    const el = host.current;
    if (!el) return;
    const ed = monaco.editor.createDiffEditor(el, {
      readOnly: true,
      originalEditable: false,
      automaticLayout: true,
      theme: 'fd-dark',
      renderSideBySide: true,
      minimap: { enabled: false },
      scrollBeyondLastLine: false,
      fontFamily: '"Cascadia Mono", Consolas, monospace',
      fontSize: terminalFontSize(useBoard.getState().settings),
    });
    editor.current = ed;
    return () => {
      const model = ed.getModel();
      ed.dispose();
      model?.original.dispose();
      model?.modified.dispose();
      editor.current = null;
    };
  }, []);

  // The font size setting applies here as in the tiles, live.
  const fontSize = useBoard((s) => terminalFontSize(s.settings));
  useEffect(() => {
    editor.current?.updateOptions({ fontSize });
  }, [fontSize]);

  useEffect(() => {
    const ed = editor.current;
    if (!ed || !diff || !('text' in diff.original) || !('text' in diff.modified)) return;
    const current = ed.getModel();
    if (current) {
      // Update the models in place, and only a side that changed, so an unchanged diff is not
      // recomputed and the view keeps its scroll position.
      if (current.original.getValue() !== diff.original.text) {
        current.original.setValue(diff.original.text);
      }
      if (current.modified.getValue() !== diff.modified.text) {
        current.modified.setValue(diff.modified.text);
      }
      return;
    }
    const lang = languageFor(params.spec.path);
    ed.setModel({
      original: monaco.editor.createModel(diff.original.text, lang),
      modified: monaco.editor.createModel(diff.modified.text, lang),
    });
  }, [diff, params.spec.path]);

  const note = error ?? (diff ? (why(diff.original) ?? why(diff.modified)) : null);
  return (
    <div className="diff">
      {onEdit && (
        <div className="editor-bar">
          <button type="button" onClick={onEdit} title="Open this file in the editor">
            Edit file
          </button>
        </div>
      )}
      {note && (
        <p className="git-note">
          {error ? `Could not read the diff: ${error}` : note}
          {error && (
            <>
              {' '}
              <button
                type="button"
                className="link-button"
                title="Read this diff again"
                onClick={() => setAttempt((n) => n + 1)}
              >
                Try again
              </button>
            </>
          )}
        </p>
      )}
      <div ref={host} className="diff-editor" hidden={note !== null} />
    </div>
  );
}
