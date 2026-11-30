// pnpm dev: build the Node packages, start the Vite dev server, then Electron pointed at it.
// Electron starts the daemon itself. Quitting Electron stops everything.
import { spawn, spawnSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';

const isWin = process.platform === 'win32';
const UI_URL = 'http://127.0.0.1:5173';
// Vite serves this back at /__fd-dev-nonce (apps/ui/vite.config.ts), which proves the server on
// the port is this run's Vite and not another process that got there first.
const NONCE = randomBytes(32).toString('hex');

// pnpm is a .cmd shim on Windows, so it needs a shell. Every argument here is a fixed literal.
function pnpm(args, opts = {}) {
  return spawn(`pnpm ${args.join(' ')}`, { stdio: 'inherit', shell: true, ...opts });
}

function killTree(child) {
  if (child.exitCode !== null || !child.pid) return;
  if (isWin) spawnSync('taskkill', ['/pid', String(child.pid), '/t', '/f'], { stdio: 'ignore' });
  else child.kill('SIGTERM');
}

async function waitForVite(timeoutMs = 30000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      const res = await fetch(`${UI_URL}/__fd-dev-nonce`);
      if (res.ok && (await res.text()) === NONCE) return;
    } catch {}
    await new Promise((r) => setTimeout(r, 250));
  }
  throw new Error(`timed out waiting for Vite at ${UI_URL}`);
}

const build = spawnSync('pnpm --filter @fd/shared --filter @fd/daemon --filter @fd/desktop build', {
  stdio: 'inherit',
  shell: true,
});
if (build.status !== 0) process.exit(build.status ?? 1);

const vite = pnpm(['--filter', '@fd/ui', 'dev'], { env: { ...process.env, FD_DEV_NONCE: NONCE } });
let electron = null;
const stop = (code) => {
  if (electron) killTree(electron);
  killTree(vite);
  process.exit(code);
};
process.on('SIGINT', () => stop(130));
// Without Vite, a reload could load whatever takes the port next, so Electron stops with it.
vite.once('exit', () => {
  console.error(`Vite stopped (is ${UI_URL} already in use?), so pnpm dev stops too.`);
  stop(1);
});

try {
  await waitForVite();
} catch (err) {
  console.error(String(err));
  stop(1);
}

electron = pnpm(['--filter', '@fd/desktop', 'start'], {
  env: { ...process.env, FD_UI_URL: UI_URL },
});
electron.on('exit', (code) => stop(code ?? 0));
