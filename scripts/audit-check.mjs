// pnpm update-app's dependency check (#320): `pnpm audit` advisories, less the ones accepted
// here after checking they cannot be reached. Each entry says why; CONTRIBUTING.md lists them too.
export const ACCEPTED_ADVISORIES = {
  // DOMPurify inside monaco-editor: both need SAFE_FOR_TEMPLATES, which Monaco never sets.
  'GHSA-hrxw-jjj6-2g2j': 'DOMPurify in monaco-editor, SAFE_FOR_TEMPLATES unused',
  'GHSA-qm7q-q8h9-jg8q': 'DOMPurify in monaco-editor, SAFE_FOR_TEMPLATES unused',
  // glob under electron-builder: build time only, on the repo's own paths.
  'GHSA-c6wh-w8c3-cv3g': 'glob in electron-builder, build only',
};

/**
 * The advisories in `pnpm audit --json` output that are not accepted, as
 * `{ id, severity, module, title }`. Throws when the output is not an audit report.
 */
export function unacceptedAdvisories(json, accepted = ACCEPTED_ADVISORIES) {
  const report = JSON.parse(json);
  if (!report || typeof report.advisories !== 'object' || report.advisories === null) {
    throw new Error('not a pnpm audit report');
  }
  return Object.values(report.advisories)
    .filter((a) => !Object.hasOwn(accepted, a.github_advisory_id))
    .map((a) => ({
      id: a.github_advisory_id,
      severity: a.severity,
      module: a.module_name,
      title: a.title,
    }));
}
