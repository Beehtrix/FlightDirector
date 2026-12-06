// pnpm publish-release: publish the version pnpm update-app just built as a GitHub release, which
// is where the installed app takes updates from (docs/SPEC.md, Updates).
//
// 1. Refuse unless the tag vX.Y.Z (apps/desktop's version) is on origin and release/dist holds
//    that version's installer and an update.json that names it.
// 2. Write the version's CHANGELOG.md section to release/notes-X.Y.Z.md.
// 3. gh release create vX.Y.Z --verify-tag with the notes, the installer, and update.json; if the
//    release exists already, upload the two files to it instead (--clobber).
//
// Every command is an argument array, never a shell string.
import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const out = path.join(root, 'release', 'dist');

function fail(message) {
  console.error(message);
  process.exit(1);
}

function run(command, args, { quiet = false } = {}) {
  if (!quiet) console.log(`> ${command} ${args.join(' ')}`);
  return spawnSync(command, args, { cwd: root, encoding: 'utf8' });
}

const { version } = JSON.parse(
  readFileSync(path.join(root, 'apps', 'desktop', 'package.json'), 'utf8'),
);
const tag = `v${version}`;

if (!run('git', ['ls-remote', '--exit-code', '--tags', 'origin', tag], { quiet: true }).stdout) {
  fail(`${tag} is not on origin yet. Push it first: git push --follow-tags`);
}

const updateJson = path.join(out, 'update.json');
if (!existsSync(updateJson)) fail(`No ${updateJson}. Run pnpm update-app first.`);
const manifest = JSON.parse(readFileSync(updateJson, 'utf8'));
if (manifest.version !== version) {
  fail(`${updateJson} is for ${manifest.version}, not ${version}. Run pnpm package.`);
}
const installer = path.join(out, manifest.file);
if (!existsSync(installer)) fail(`No installer at ${installer}.`);

// The version's section of the changelog, from its heading to the next version's.
const changelog = readFileSync(path.join(root, 'CHANGELOG.md'), 'utf8');
const start = changelog.indexOf(`\n## ${version} `);
if (start < 0) fail(`CHANGELOG.md has no "## ${version}" section.`);
const body = changelog.slice(changelog.indexOf('\n', start + 1) + 1);
const next = body.indexOf('\n## ');
const notes = path.join(root, 'release', `notes-${version}.md`);
// The installer is unsigned (#12), so every release says what Windows will show.
const smartScreen =
  "The installer is not code-signed, so Windows SmartScreen may say it protected your PC the first time you run it. Choose **More info**, then **Run anyway**. Updates from inside the app check each installer against this release's `update.json` (size and SHA-512) before running it.";
writeFileSync(
  notes,
  `${(next < 0 ? body : body.slice(0, next)).trim()}\n\n---\n\n${smartScreen}\n`,
);

const exists =
  run('gh', ['release', 'view', tag, '--json', 'tagName'], { quiet: true }).status === 0;
const published = exists
  ? run('gh', ['release', 'upload', tag, installer, updateJson, '--clobber'])
  : run('gh', [
      'release',
      'create',
      tag,
      '--verify-tag',
      '--title',
      `FlightDirector ${version}`,
      '--notes-file',
      notes,
      installer,
      updateJson,
    ]);
if (published.status !== 0) fail(published.stderr || 'gh failed');
console.log(published.stdout.trim());
console.log(`\n${tag} is published with its installer and update.json.`);
console.log('Installed apps offer it in Settings within the hour (or at once with Check now).');
