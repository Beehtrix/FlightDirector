// pnpm update-app: release the next patch version to the installed app.
//
// 1. Refuse to run with uncommitted changes, so the release commit holds only the version bump.
// 2. pnpm verify.
// 3. Bump apps/desktop's patch version, commit it ("chore(release): x.y.z"), and tag the commit
//    vx.y.z. Neither is pushed; push with git push --follow-tags.
// 4. pnpm package. The installed app watches release/dist and offers the update in Settings.
import { spawnSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

function git(...args) {
  const r = spawnSync('git', args, { cwd: root, encoding: 'utf8' });
  if (r.status !== 0) {
    console.error(r.stderr || `git ${args.join(' ')} failed`);
    process.exit(r.status ?? 1);
  }
  return r.stdout;
}

// pnpm is a .cmd shim on Windows, so it needs a shell. Every argument here is a fixed literal.
function pnpm(command) {
  console.log(`> pnpm ${command}`);
  const r = spawnSync(`pnpm ${command}`, { cwd: root, stdio: 'inherit', shell: true });
  if (r.status !== 0) process.exit(r.status ?? 1);
}

if (git('status', '--porcelain').trim() !== '') {
  console.error(
    'Commit or stash your changes first: the release commit should hold only the version bump.',
  );
  process.exit(1);
}

pnpm('verify');

const pkgFile = path.join(root, 'apps', 'desktop', 'package.json');
const pkg = JSON.parse(readFileSync(pkgFile, 'utf8'));
const [major, minor, patch] = pkg.version.split('.').map(Number);
pkg.version = `${major}.${minor}.${patch + 1}`;
writeFileSync(pkgFile, `${JSON.stringify(pkg, null, 2)}\n`);
git('add', pkgFile);
git('commit', '-q', '-m', `chore(release): ${pkg.version}`);
git('tag', '-a', `v${pkg.version}`, '-m', `FlightDirector ${pkg.version}`);
console.log(`Committed chore(release): ${pkg.version} and tagged v${pkg.version} (not pushed)`);

pnpm('package');
console.log(
  `\nFlightDirector ${pkg.version} is ready. Open Settings in the app and choose Restart to update.`,
);
