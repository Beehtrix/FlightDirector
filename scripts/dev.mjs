// pnpm dev: build the Node packages, start the Vite dev server, then Electron pointed at it.
// Electron starts the daemon itself. Quitting Electron stops everything.
import { spawn, spawnSync } from 'node:child_process';

const isWin = process.platform === 'win32';
const UI_URL = 'http://127.0.0.1:5173';

// pnpm is a .cmd shim on Windows, so it needs a shell. Every argument here is a fixed literal.
function pnpm(args, opts = {}) {
  return spawn(`pnpm ${args.join(' ')}`, { stdio: 'inherit', shell: true, ...opts });
}

function killTree(child) {
  if (child.exitCode !== null || !child.pid) return;
  if (isWin) spawnSync('taskkill', ['/pid', String(child.pid), '/t', '/f'], { stdio: 'ignore' });
  else child.kill('SIGTERM');
}

async function waitForUrl(url, timeoutMs = 30000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      if ((await fetch(url)).ok) return;
    } catch {}
    await new Promise((r) => setTimeout(r, 250));
  }
  throw new Error(`timed out waiting for ${url}`);
}

const build = spawnSync('pnpm --filter @fd/shared --filter @fd/daemon --filter @fd/desktop build', {
  stdio: 'inherit',
  shell: true,
});
if (build.status !== 0) process.exit(build.status ?? 1);

const vite = pnpm(['--filter', '@fd/ui', 'dev']);
const stop = (code) => {
  killTree(vite);
  process.exit(code);
};
process.on('SIGINT', () => stop(130));

try {
  await waitForUrl(UI_URL);
} catch (err) {
  console.error(String(err));
  stop(1);
}

const electron = pnpm(['--filter', '@fd/desktop', 'start'], {
  env: { ...process.env, FD_UI_URL: UI_URL },
});
electron.on('exit', (code) => stop(code ?? 0));
