// The version pnpm update-app releases: the next patch by default, or one given on the command
// line (pnpm update-app 1.0.0) for a minor or major release.

/** @param {string} v */
function parse(v) {
  // No leading zeros: "01.5.0" is not a version npm or electron-builder accepts, and it would be
  // committed and tagged before packaging fails on it.
  const m = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/.exec(v);
  return m ? [Number(m[1]), Number(m[2]), Number(m[3])] : null;
}

/**
 * The version to release after `current`: `requested` if given (x.y.z and higher than
 * `current`), otherwise the next patch. Returns { version } or { error }.
 * @param {string} current
 * @param {string | undefined} requested
 */
export function releaseVersion(current, requested) {
  const now = parse(current);
  if (!now) return { error: `the current version ${current} is not x.y.z` };
  if (requested === undefined) return { version: `${now[0]}.${now[1]}.${now[2] + 1}` };
  const next = parse(requested);
  if (!next) return { error: `${requested} is not a version like 1.0.0` };
  for (let i = 0; i < 3; i++) {
    if (next[i] > now[i]) return { version: requested };
    if (next[i] < now[i]) break;
  }
  return { error: `${requested} is not higher than the current version ${current}` };
}
