// pnpm e2e: an end-to-end smoke test of the real app (Electron main, preload, the daemon process,
// PATH resolution of claude, the generated hook settings, and the UI), with the stand-in claude.
// Not part of `pnpm verify`. Windows only. Run `pnpm build` first.
//
// It starts its own isolated instance, starts a saved launch of two flights, and checks in the
// page that both reach done and that one reaches needs-you on the way, answered on its card.
// It exits non-zero on failure, and always stops its instance and deletes its temp folder.
import { button, DEMO_PORT, withDemo } from './lib.mjs';

const FLIGHTS = ['storefront-web', 'billing-service'];
const ASKS = 'billing-service';

// Runs in the page: keeps every status each flight row has shown, since done turns to idle as
// soon as the flight is looked at.
const WATCH = `(() => {
  const statuses = ['starting', 'idle', 'working', 'needs-you', 'done', 'exited', 'error'];
  window.__seen = {};
  const note = () => {
    for (const r of document.querySelectorAll('.flight-row')) {
      const name = r.querySelector('.name')?.textContent.trim();
      const status = statuses.find((s) => r.classList.contains('row-' + s));
      if (!name || !status) continue;
      const seen = (window.__seen[name] ??= []);
      if (!seen.includes(status)) seen.push(status);
    }
  };
  new MutationObserver(note).observe(document.body, {
    subtree: true, childList: true, attributes: true, attributeFilter: ['class'],
  });
  note();
})()`;
const saw = (name, status) =>
  `(window.__seen[${JSON.stringify(name)}] ?? []).includes(${JSON.stringify(status)})`;

if (process.platform !== 'win32') {
  console.log('pnpm e2e runs on Windows only; skipped.');
  process.exit(0);
}

try {
  const smoke = (repo) => [
    {
      name: 'Smoke',
      flights: FLIGHTS.map((name) => ({ name, repoPath: repo(name), prompt: 'Do the task' })),
    },
  ];
  await withDemo(DEMO_PORT + 1, { launches: smoke }, async (cdp) => {
    const step = async (label, expression) => {
      try {
        await cdp.waitFor(expression, label, 60000);
      } catch (err) {
        const seen = JSON.stringify(await cdp.js('window.__seen').catch(() => null));
        throw new Error(`${err.message} Statuses seen: ${seen}`);
      }
      console.log(`ok  ${label}`);
    };
    await cdp.js(WATCH);
    await cdp.click(button('Smoke'), 'the Smoke saved launch');
    for (const name of FLIGHTS) await step(`${name} is working`, saw(name, 'working'));
    await step(`${ASKS} needs you`, saw(ASKS, 'needs-you'));
    await cdp.click(
      button('Allow', "(document.querySelector('.permission-card') ?? document)"),
      'Allow on the permission card',
    );
    for (const name of FLIGHTS) await step(`${name} is done`, saw(name, 'done'));
  });
  console.log('e2e passed');
} catch (err) {
  console.error(`e2e failed: ${err.message}`);
  process.exitCode = 1;
}
