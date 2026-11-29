import type { DiffResponse, DiffSpec, FileText } from '@fd/shared';
import { useEffect, useRef, useState } from 'react';
import type { GitApi } from './GitPanel';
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

/** A read-only Monaco diff of one file. Working tree diffs follow the repo as it changes. */
export default function DiffPanel({ git, params }: { git: GitApi; params: DiffParams }) {
  const host = useRef<HTMLDivElement>(null);
  const editor = useRef<monaco.editor.IStandaloneDiffEditor | null>(null);
  const tick = useBoard((s) => s.gitTicks[params.flightId] ?? 0);
  const [diff, setDiff] = useState<DiffResponse | null>(null);
  const [error, setError] = useState<string | null>(null);

  // A commit never changes; staged and working tree diffs refetch when the repo changes.
  const refresh = params.spec.kind === 'commit' ? 0 : tick;
  // biome-ignore lint/correctness/useExhaustiveDependencies: refresh only triggers a refetch when the repo changes
  useEffect(() => {
    let cancelled = false;
    git.diff(params.flightId, params.spec).then(
      (d) => !cancelled && setDiff(d),
      (err: unknown) => !cancelled && setError(String(err)),
    );
    return () => {
      cancelled = true;
    };
  }, [git, params.flightId, params.spec, refresh]);

  useEffect(() => {
    const el = host.current;
    if (!el) return;
    const ed = monaco.editor.createDiffEditor(el, {
      readOnly: true,
      originalEditable: false,
      automaticLayout: true,
      theme: 'vs-dark',
      renderSideBySide: true,
      minimap: { enabled: false },
      scrollBeyondLastLine: false,
      fontFamily: '"Cascadia Mono", Consolas, monospace',
      fontSize: 13,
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

  useEffect(() => {
    const ed = editor.current;
    if (!ed || !diff || !('text' in diff.original) || !('text' in diff.modified)) return;
    const lang = languageFor(params.spec.path);
    const old = ed.getModel();
    ed.setModel({
      original: monaco.editor.createModel(diff.original.text, lang),
      modified: monaco.editor.createModel(diff.modified.text, lang),
    });
    old?.original.dispose();
    old?.modified.dispose();
  }, [diff, params.spec.path]);

  const note = error ?? (diff ? (why(diff.original) ?? why(diff.modified)) : null);
  return (
    <div className="diff">
      {note && <p className="git-note">{note}</p>}
      <div ref={host} className="diff-editor" hidden={note !== null} />
    </div>
  );
}
