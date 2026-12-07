// Pure parts of the release scripts, tested in release-notes.test.mjs: the changelog section that
// becomes a release's notes (publish-release.mjs) and the update.json written beside the
// installer (package.mjs), which installed apps check every download against.
import { createHash } from 'node:crypto';

/**
 * The body of the `## <version> ` section of a changelog, from its heading to the next `## `
 * heading (or the end), trimmed; null when there is none. The space after the version keeps
 * 1.7.7 from matching 1.7.70. CRLF line ends work too.
 */
export function changelogSection(text, version) {
  const heading = `## ${version} `;
  const start = text.startsWith(heading) ? 0 : text.indexOf(`\n${heading}`);
  if (start < 0) return null;
  const lineEnd = text.indexOf('\n', start + 1);
  if (lineEnd < 0) return '';
  const body = text.slice(lineEnd + 1);
  const next = body.search(/(^|\n)## /);
  return (next < 0 ? body : body.slice(0, next)).trim();
}

/** update.json for an installer: its version, bare file name, SHA-512 (hex), and size. */
export function updateManifest(version, file, bytes, builtAt = new Date()) {
  return {
    version,
    file,
    sha512: createHash('sha512').update(bytes).digest('hex'),
    size: bytes.length,
    builtAt: builtAt.toISOString(),
  };
}
