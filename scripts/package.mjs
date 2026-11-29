// pnpm package: build FlightDirector Setup.exe (NSIS) in release/dist.
//
// 1. Build every workspace.
// 2. Stage a self-contained app in release/app: the desktop package with its production
//    dependencies (pnpm deploy copies the workspace packages in as real files) and the built UI.
// 3. Run electron-builder on that folder (config: scripts/electron-builder.json).
//
// The app is not packed into an asar archive: the daemon runs as its own Node process and
// node-pty loads native binaries, both simpler and sturdier with plain files.
import { spawnSync } from 'node:child_process';
import { cpSync, existsSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const stage = path.join(root, 'release', 'app');
const out = path.join(root, 'release', 'dist');

// pnpm is a .cmd shim on Windows, so it needs a shell. Every argument here is a fixed literal.
function run(command) {
  console.log(`> ${command}`);
  const r = spawnSync(command, { cwd: root, stdio: 'inherit', shell: true });
  if (r.status !== 0) process.exit(r.status ?? 1);
}

run('pnpm build');

rmSync(path.join(root, 'release'), { recursive: true, force: true });
// --legacy: copy workspace dependencies without inject-workspace-packages. Hoisted: a flat
// node_modules with no symlinks, which an installer can carry as-is.
run('pnpm --filter @fd/desktop deploy --prod --legacy --config.node-linker=hoisted release/app');
cpSync(path.join(root, 'apps', 'ui', 'dist'), path.join(stage, 'ui'), { recursive: true });

// The installer names the install folder after the package (Programs\<name>), so the staged app
// gets a plain name instead of the workspace's "@fd/desktop".
const stagedPkg = path.join(stage, 'package.json');
writeFileSync(
  stagedPkg,
  `${JSON.stringify({ ...JSON.parse(readFileSync(stagedPkg, 'utf8')), name: 'flightdirector' }, null, 2)}\n`,
);

for (const required of [
  'dist/main.js',
  'dist/preload.cjs',
  'ui/index.html',
  'node_modules/node-pty',
  'node_modules/@fd/daemon/dist/main.js',
]) {
  if (!existsSync(path.join(stage, required))) {
    console.error(`staging is missing ${required}`);
    process.exit(1);
  }
}

run(
  `pnpm exec electron-builder --win nsis --projectDir release/app --config ${JSON.stringify(path.join(root, 'scripts', 'electron-builder.json'))}`,
);

const version = JSON.parse(readFileSync(path.join(stage, 'package.json'), 'utf8')).version;
console.log(`\nInstaller: ${path.join(out, `FlightDirector Setup ${version}.exe`)}`);
