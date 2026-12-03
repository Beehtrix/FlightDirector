// pnpm demo:drive: the scripted tour of the demo FlightDirector, driven over its DevTools port.
// It uses the instance `pnpm demo` started, or starts its own and stops it when the tour ends.
//
//   pnpm demo:drive                    the whole tour: a mission, then flights
//   pnpm demo:drive flights            only the named parts (mission, flights)
//   pnpm demo:drive --frames <folder>  also save every frame the page paints, with frames.txt
//                                      (an ffmpeg concat list) and markers.json, for a recording
//   pnpm demo:shots (--shots)          retake the README screenshots in docs/images (the mission's,
//                                      then board, git, files, and list) from a fresh instance
//
// Protocol input does not move the OS cursor, so the tour draws its own in the page.
import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { button, connect, DEMO_PORT, demoRunning, row, rowIs, sleep, withDemo } from './lib.mjs';

const args = process.argv.slice(2);
const shots = args.includes('--shots');
const framesDir = args.includes('--frames') ? args[args.indexOf('--frames') + 1] : null;
const parts = args.filter((a, i) => !a.startsWith('--') && args[i - 1] !== '--frames');
const images = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  '..',
  '..',
  'docs',
  'images',
);
// The size of the mission screenshots in docs/images.
const SHOT = { width: 1384, height: 841 };
const GOAL = 'Add refunds: an API endpoint, a form on the order page, and docs for both.';

const t0 = Date.now();
const markers = [];
function mark(label) {
  markers.push({ label, t: (Date.now() - t0) / 1000 });
  console.log(`${((Date.now() - t0) / 1000).toFixed(1).padStart(5)} s  ${label}`);
}

const CURSOR = `(() => {
  if (document.getElementById('demo-cursor')) return;
  const style = document.createElement('style');
  style.textContent = '#demo-cursor { position: fixed; left: 0; top: 0; z-index: 2147483647;' +
    ' pointer-events: none; transition: transform 450ms cubic-bezier(.3,.7,.2,1);' +
    ' filter: drop-shadow(0 1px 2px rgba(0,0,0,.6)); }';
  document.head.appendChild(style);
  const c = document.createElement('div');
  c.id = 'demo-cursor';
  c.innerHTML = '<svg viewBox="0 0 22 22" width="22" height="22"><path d="M3 2 L3 18 L7.5 14 L10.5 20.5 L13 19.4 L10 13 L16 13 Z" fill="#fff" stroke="#0a0b0d" stroke-width="1.3" stroke-linejoin="round"/></svg>';
  document.body.appendChild(c);
})()`;

const within = (selector) => `(document.querySelector(${JSON.stringify(selector)}) ?? document)`;
const terminal = (name) =>
  `[...document.querySelectorAll('.dv-groupview')].find((g) => [...g.querySelectorAll('.dv-tab')].some((t) => t.textContent.includes(${JSON.stringify(name)})))?.querySelector('.xterm-screen')`;
const finished = (name) => rowIs(name, 'done', 'idle');
const card = '.permission-card';
// A landed mission folds to one line in the list, so look for the phase on either form.
const landed = "!!document.querySelector('.phase-landed')";
const blocked = "(document.querySelector('.mission-blocked')?.textContent ?? '')";

async function tour(cdp) {
  const { js, waitFor, send } = cdp;
  if (!shots) await js(CURSOR);

  /** Clicks like a person: the cursor glides there first (not for screenshots). */
  async function click(expression, label) {
    const p = await cdp.center(expression, label);
    if (!shots) {
      await js(
        `document.getElementById('demo-cursor').style.transform = 'translate(${p.x - 3}px, ${p.y - 2}px)'`,
      );
      await sleep(550);
    }
    await cdp.clickAt(p);
    // The real pointer leaves at once (the drawn cursor stays), so no tooltip opens on what is
    // under it: a Recent folder's shows its full path, with the user's name in it.
    await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: 0, y: 0 });
    await sleep(200);
  }
  async function type(text) {
    if (shots) return send('Input.insertText', { text });
    for (const ch of text) {
      await send('Input.insertText', { text: ch });
      await sleep(25 + Math.random() * 30);
    }
  }
  async function enter() {
    const key = { key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13 };
    await send('Input.dispatchKeyEvent', { type: 'keyDown', text: '\r', ...key });
    await send('Input.dispatchKeyEvent', { type: 'keyUp', ...key });
  }
  /** A pause for the viewer; screenshots do not need it. */
  const beat = (ms) => (shots ? undefined : sleep(ms));
  async function still(name) {
    if (!shots) return;
    // Off whatever was clicked last, so no tooltip (a row's shows its folder) is in the picture.
    await send('Input.dispatchMouseEvent', {
      type: 'mouseMoved',
      x: SHOT.width / 2,
      y: SHOT.height / 2,
    });
    // Let the terminals and the list finish painting.
    await sleep(1200);
    const { data } = await send('Page.captureScreenshot', { format: 'png' });
    writeFileSync(path.join(images, `${name}.png`), Buffer.from(data, 'base64'));
    console.log(`        saved docs/images/${name}.png`);
  }
  async function allow(label, shot) {
    await waitFor(`!!document.querySelector('${card}')`, `${label}: its permission card`, 60000);
    if (shot) await still(shot);
    await click(button('Allow', within(card)), 'Allow');
  }

  const steps = {
    async flights() {
      mark('The board: a saved launch and Recent in the flight list');
      await beat(1500);
      mark('One flight: storefront-web from Recent');
      await click(button('storefront-web'), 'storefront-web in Recent');
      await waitFor(rowIs('storefront-web', 'idle'), 'storefront-web to be idle');
      await click(terminal('storefront-web'), 'the storefront-web tile');
      await type('Show an empty state in the cart drawer');
      await enter();
      await waitFor(rowIs('storefront-web', 'working'), 'storefront-web to be working');
      mark('Working');
      await waitFor(finished('storefront-web'), 'storefront-web to finish', 40000);
      mark('Done');
      await beat(1200);

      mark('Four more: the Morning saved launch, one click');
      await click(button('Morning'), 'the Morning saved launch');
      await waitFor(rowIs('billing-service', 'needs-you'), 'billing-service to need you', 60000);
      mark('billing-service needs you: red, with a card under Waiting on you');
      await beat(2000);
      await still('board');
      await allow('billing-service');
      mark('Allowed on the card');
      const morning = ['deploy-cli', 'docs-site', 'mobile-app', 'billing-service'];
      await waitFor(morning.map(finished).join(' && '), 'the Morning flights to finish', 60000);
      await beat(1200);

      mark('Git panel: the worktree flight and its changes');
      await click(`(${row('mobile-app')})?.querySelector('.name')`, 'the mobile-app row');
      await click(button('Git', within('.panel-tabs')), 'the Git view');
      await waitFor(
        "(document.querySelector('.git-branch-name')?.textContent ?? '').includes('flight/dark-mode')",
        'the flight/dark-mode branch in the Git panel',
      );
      await click(
        "[...document.querySelectorAll('.git-files button')].find((b) => b.textContent.includes('theme.ts'))",
        'theme.ts in Changes',
      );
      mark('The diff of theme.ts');
      await beat(3000);
      await still('git');
      if (!shots) return;

      // Only for the screenshots: the Files view with a file open, then the list view.
      const treeItem = (name) =>
        `[...document.querySelectorAll('.tree button')].find((b) => b.querySelector('.tree-name')?.textContent === ${JSON.stringify(name)})`;
      await click(button('4'), 'layout 4');
      await click(`(${row('mobile-app')})?.querySelector('.name')`, 'the mobile-app row');
      await click(button('Files', within('.panel-tabs')), 'the Files view');
      await click(treeItem('src'), 'src in the Files view');
      await click(treeItem('theme.ts'), 'theme.ts in the Files view');
      await waitFor("!!document.querySelector('.monaco-editor')", 'the editor');
      await still('files');
      await click(button('List'), 'the list view');
      await waitFor("!!document.querySelector('.list-view')", 'the list view');
      await still('list');
    },

    async mission() {
      mark('A mission: Launch, Mission, a repo, and a goal');
      await click(button('Launch'), 'Launch');
      await click(button('Mission', within('.launch-mode')), 'Mission');
      await click(button('orders-api', within('.mission-form')), 'orders-api in the mission form');
      await click("document.querySelector('.mission-form textarea')", 'the goal box');
      await type(GOAL);
      await beat(800);
      await click(button('Start mission', within('.mission-form')), 'Start mission');
      await waitFor("!!document.querySelector('.plan-card')", 'the plan card', 60000);
      mark('The Flight Director proposes a plan');
      await beat(2500);
      await still('mission-plan');
      await click(button('Approve', within('.plan-card')), 'Approve');
      mark('Approved: the crew starts');
      await allow('the member api', 'mission-permission');
      mark('A member needed a permission: allowed on its card');
      // Any later card is allowed too, so the tour never stalls.
      const end = Date.now() + 120000;
      while (!(await js(landed))) {
        const why = await js(blocked);
        if (why || Date.now() > end) throw new Error(`The mission did not land. ${why}`);
        if (await js(`!!document.querySelector('${card}')`)) await allow('a member');
        await sleep(300);
      }
      mark('Landed on main');
      await beat(1200);
      // Two tall tiles, so the mission view has room for the goal, the crew, and the log.
      await click(button('2'), 'layout 2');
      await click("document.querySelector('.mission-open')", 'the mission name');
      await waitFor("!!document.querySelector('.mission-panel .mission-log')", 'the mission view');
      mark('The mission view: the goal, the crew, and the log');
      await still('mission-view');
      await beat(3000);
      if (!shots) return;
      // The flights' screenshots come next, on a board without the mission's view and members:
      // both are closed (the Director stays, under the mission's one-line heading).
      await js(
        "[...document.querySelectorAll('.dv-tab')].find((t) => t.textContent.includes('Mission'))?.querySelector('.dv-default-tab-action')?.click()",
      );
      await js(
        "[...document.querySelectorAll('button')].find((b) => b.textContent.trim() === 'Close mission')?.click()",
      );
      await sleep(500);
    },
  };

  let recording = Boolean(framesDir);
  const frames = [];
  if (framesDir) mkdirSync(path.join(framesDir, 'frames'), { recursive: true });
  const recorder = (async () => {
    while (recording) {
      const t = Date.now();
      const { data } = await send('Page.captureScreenshot', { format: 'jpeg', quality: 92 });
      const name = `f${String(frames.length + 1).padStart(5, '0')}.jpg`;
      writeFileSync(path.join(framesDir, 'frames', name), Buffer.from(data, 'base64'));
      frames.push({ name, t: t / 1000 });
      await sleep(Math.max(0, 90 - (Date.now() - t)));
    }
  })();
  try {
    if (shots) {
      // The page at a fixed size and scale, whatever the window and the display are.
      await send('Emulation.setDeviceMetricsOverride', {
        ...SHOT,
        deviceScaleFactor: 1,
        mobile: false,
      });
    }
    // The mission goes first: its form offers the most recent repos, and the flights add more.
    for (const part of shots || parts.length === 0 ? ['mission', 'flights'] : parts) {
      if (!steps[part]) throw new Error(`No part named ${part}. Parts: ${Object.keys(steps)}.`);
      await steps[part]();
    }
  } finally {
    recording = false;
    await recorder.catch(() => undefined);
    if (framesDir && frames.length > 0) {
      const list = frames.map((f, i) => {
        const shown = Math.max(0.01, (frames[i + 1]?.t ?? f.t + 1.5) - f.t);
        return `file 'frames/${f.name}'\nduration ${shown.toFixed(3)}`;
      });
      list.push(`file 'frames/${frames.at(-1).name}'`);
      writeFileSync(path.join(framesDir, 'frames.txt'), `${list.join('\n')}\n`);
      writeFileSync(path.join(framesDir, 'markers.json'), `${JSON.stringify(markers, null, 2)}\n`);
      console.log(`${frames.length} frames in ${framesDir}`);
    }
  }
}

try {
  if (shots) {
    await withDemo(DEMO_PORT + 1, {}, tour);
  } else if (await demoRunning(DEMO_PORT)) {
    const cdp = await connect(DEMO_PORT);
    try {
      await tour(cdp);
    } finally {
      cdp.close();
    }
  } else {
    await withDemo(DEMO_PORT, {}, tour);
  }
} catch (err) {
  console.error(err.message);
  process.exitCode = 1;
}
