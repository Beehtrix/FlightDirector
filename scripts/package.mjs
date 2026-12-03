// pnpm package: build FlightDirector Setup.exe (NSIS) and update.json in release/dist.
//
// 1. Build every workspace.
// 2. Stage a self-contained app in release/app: the desktop package with its production
//    dependencies (pnpm deploy copies the workspace packages in as real files), the built UI, and
//    build-info.json naming release/dist as the folder the installed app takes updates from.
// 3. Run electron-builder on that folder (config: scripts/electron-builder.json).
// 4. Make release/dist private (only this user, SYSTEM, and Administrators can change it or the
//    files in it), as the installed app requires before it installs from it, and check it is.
// 5. Write release/dist/update.json (version, installer, SHA-512, size), last and atomically, so
//    an installed app watching the folder only ever sees a finished build.
//
// The app is not packed into an asar archive: the daemon runs as its own Node process and
// node-pty loads native binaries, both simpler and sturdier with plain files.
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import {
  cpSync,
  existsSync,
  readFileSync,
  renameSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const stage = path.join(root, 'release', 'app');
const out = path.join(root, 'release', 'dist');

// pnpm is a .cmd shim on Windows, so it needs a shell. Every argument here is a fixed literal.
function run(command) {
  console.log(`> ${command}`);
  const r = spawnSync(command, { cwd: root, stdio: 'inherit', shell: true });
  if (r.status !== 0) process.exit(r.status ?? 1);
}

// What dev runs (apps/desktop's electron) must be what ships (electron-builder's electronVersion,
// needed because deploy --prod drops devDependencies). Stop before building if they differ.
const devElectron = JSON.parse(
  readFileSync(path.join(root, 'apps', 'desktop', 'package.json'), 'utf8'),
).devDependencies?.electron;
const shippedElectron = JSON.parse(
  readFileSync(path.join(root, 'scripts', 'electron-builder.json'), 'utf8'),
).electronVersion;
if (devElectron !== shippedElectron) {
  console.error(
    `apps/desktop uses electron ${devElectron}, but scripts/electron-builder.json ships ${shippedElectron}. Make them match.`,
  );
  process.exit(1);
}

run('pnpm build');

// Keep release/dist: an installed app may be watching it for updates. Only the staging folder and
// the unpacked build are replaced.
rmSync(stage, { recursive: true, force: true });
rmSync(path.join(out, 'win-unpacked'), { recursive: true, force: true });
// --legacy: copy workspace dependencies without inject-workspace-packages. Hoisted: a flat
// node_modules with no symlinks, which an installer can carry as-is.
run('pnpm --filter @fd/desktop deploy --prod --legacy --config.node-linker=hoisted release/app');
cpSync(path.join(root, 'apps', 'ui', 'dist'), path.join(stage, 'ui'), { recursive: true });
writeFileSync(
  path.join(stage, 'build-info.json'),
  `${JSON.stringify({ updateSource: out }, null, 2)}\n`,
);

// The installer names the install folder after the package (Programs\<name>), so the staged app
// gets a plain name instead of the workspace's "@fd/desktop".
const stagedPkg = path.join(stage, 'package.json');
const pkg = { ...JSON.parse(readFileSync(stagedPkg, 'utf8')), name: 'flightdirector' };
writeFileSync(stagedPkg, `${JSON.stringify(pkg, null, 2)}\n`);

for (const required of [
  'dist/main.js',
  'dist/preload.cjs',
  'ui/index.html',
  'build-info.json',
  'assets/icon.ico',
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

// electron-builder.json leaves out node-pty's other platforms, symbols, and sources. What node-pty
// loads on win32-x64 must still be in the build.
const unpacked = path.join(out, 'win-unpacked', 'resources', 'app', 'node_modules', 'node-pty');
for (const required of [
  'lib/index.js',
  'prebuilds/win32-x64/pty.node',
  'prebuilds/win32-x64/conpty.node',
  'prebuilds/win32-x64/conpty_console_list.node',
  'prebuilds/win32-x64/conpty/conpty.dll',
  'prebuilds/win32-x64/conpty/OpenConsole.exe',
]) {
  if (!existsSync(path.join(unpacked, required))) {
    console.error(`the build is missing node-pty's ${required}`);
    process.exit(1);
  }
}

const file = `FlightDirector Setup ${pkg.version}.exe`;
const installer = path.join(out, file);

// The same ACL code the app checks with (built by pnpm build above). Done after the installer is
// written, so it and everything else already inside are reset to the private ACL, and before
// update.json, which then inherits it.
const { makePrivate, sharedFolderReason } = await import(
  pathToFileURL(path.join(root, 'apps', 'desktop', 'dist', 'acl.js')).href
);
console.log(`> make ${out} private`);
await makePrivate(out);
const shared = await sharedFolderReason(out, [file], { parents: false });
if (shared) {
  console.error(`${out} is still not private, so the installed app would refuse it:\n${shared}`);
  process.exit(1);
}
// The folders above it are the user's own (the repo, its drive): only said, never changed here.
const above = await sharedFolderReason(out, [file]);
if (above) console.warn(`> the installed app will not install from ${out} yet:\n${above}`);

const manifest = {
  version: pkg.version,
  file,
  sha512: createHash('sha512').update(readFileSync(installer)).digest('hex'),
  size: statSync(installer).size,
  builtAt: new Date().toISOString(),
};
const tmp = path.join(out, 'update.json.tmp');
writeFileSync(tmp, `${JSON.stringify(manifest, null, 2)}\n`);
renameSync(tmp, path.join(out, 'update.json'));

console.log(`\nInstaller: ${installer}`);
console.log(`Update:    ${pkg.version}, offered to the installed app from ${out}`);
