import type { FileText } from '@fd/shared';
import { useEffect, useRef, useState } from 'react';
import type { GitApi } from './GitPanel';
import { languageFor, monaco } from './monaco';
import { useBoard } from './store';

export interface FileParams {
  flightId: string;
  path: string;
}

function why(file: FileText): string | null {
  if ('binary' in file) return 'Binary file; not shown.';
  if ('tooLarge' in file) return 'File too large to show (over 2 MB).';
  return null;
}

/** One file, read-only, in Monaco (syntax coloring and Find). Follows the file as it changes. */
export default function FilePanel({ git, params }: { git: GitApi; params: FileParams }) {
  const host = useRef<HTMLDivElement>(null);
  const editor = useRef<monaco.editor.IStandaloneCodeEditor | null>(null);
  const tick = useBoard((s) => s.gitTicks[params.flightId] ?? 0);
  const [file, setFile] = useState<FileText | null>(null);
  const [error, setError] = useState<string | null>(null);

  // biome-ignore lint/correctness/useExhaustiveDependencies: tick only triggers a reload when the repo changes
  useEffect(() => {
    let cancelled = false;
    git.readFile(params.flightId, params.path).then(
      (f) => {
        if (cancelled) return;
        setFile(f);
        setError(null);
      },
      (err: unknown) => !cancelled && setError(err instanceof Error ? err.message : String(err)),
    );
    return () => {
      cancelled = true;
    };
  }, [git, params.flightId, params.path, tick]);

  useEffect(() => {
    const el = host.current;
    if (!el) return;
    const ed = monaco.editor.create(el, {
      readOnly: true,
      domReadOnly: true,
      automaticLayout: true,
      theme: 'vs-dark',
      minimap: { enabled: false },
      scrollBeyondLastLine: false,
      fontFamily: '"Cascadia Mono", Consolas, monospace',
      fontSize: 13,
    });
    editor.current = ed;
    return () => {
      ed.getModel()?.dispose();
      ed.dispose();
      editor.current = null;
    };
  }, []);

  useEffect(() => {
    const ed = editor.current;
    if (!ed || !file || !('text' in file)) return;
    const model = ed.getModel();
    if (model && model.getValue() === file.text) return;
    // Keep the scroll position when the file changes on disk.
    const view = ed.saveViewState();
    const next = monaco.editor.createModel(file.text, languageFor(params.path));
    ed.setModel(next);
    if (view) ed.restoreViewState(view);
    model?.dispose();
  }, [file, params.path]);

  const note = error ?? (file ? why(file) : null);
  return (
    <div className="diff">
      {note && <p className="git-note">{note}</p>}
      <div ref={host} className="diff-editor" hidden={note !== null} />
    </div>
  );
}
