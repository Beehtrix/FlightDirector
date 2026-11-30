// Monaco for the diff tiles and the file editor tiles. Loaded lazily with the first DiffPanel or
// FilePanel, so the board does not pay for it. Only the core editor, syntax coloring for each
// language (loaded on demand), and Find: diffs and simple edits need no language services, whose
// workers would add megabytes. The editor worker is inlined (a blob URL) because packaged builds
// load from file://, where Chromium refuses worker scripts.
import * as monaco from 'monaco-editor/editor/editor.api';
import 'monaco-editor/basic-languages/monaco.contribution';
import 'monaco-editor/editor/contrib/find/browser/findController';
import EditorWorker from 'monaco-editor/editor/editor.worker?worker&inline';
// The icon font (diff +/- markers, Find widget buttons). The full editor.main imports it; the
// trimmed core above does not.
import 'monaco-codicon.css';

self.MonacoEnvironment = { getWorker: () => new EditorWorker() };

// vs-dark on the app's ground surface, so editors and diffs sit flush with the terminals.
monaco.editor.defineTheme('fd-dark', {
  base: 'vs-dark',
  inherit: true,
  rules: [],
  colors: {
    'editor.background': '#0f1114',
    'editorGutter.background': '#0f1114',
    'minimap.background': '#0f1114',
    'editorLineNumber.foreground': '#4b525b',
    'editorLineNumber.activeForeground': '#aeb5bd',
  },
});

/** Monaco's language id for a file name, or plaintext. */
export function languageFor(path: string): string {
  const name = path.slice(path.lastIndexOf('/') + 1).toLowerCase();
  const dot = name.lastIndexOf('.');
  const ext = dot < 0 ? '' : name.slice(dot);
  for (const lang of monaco.languages.getLanguages()) {
    if (lang.filenames?.some((f) => f.toLowerCase() === name)) return lang.id;
    if (ext && lang.extensions?.includes(ext)) return lang.id;
  }
  return 'plaintext';
}

export { monaco };
