// pnpm demo: an isolated FlightDirector with demo repos and a stand-in claude, for trying the
// app, recording it, and driving it with `pnpm demo:drive`. Run `pnpm build` first.
// It stays up until the app is quit (tray menu, Quit) or Ctrl+C here; both delete its temp folder.
import { createDemo, DEMO_PORT, demoAlive, sleep, startDemo, stopDemo } from './lib.mjs';

const demo = createDemo();
const stop = () => void stopDemo(demo).then(() => process.exit(0));
process.on('SIGINT', stop);
process.on('SIGTERM', stop);
try {
  await startDemo(demo, DEMO_PORT);
  console.log(`Demo FlightDirector is running (DevTools port ${DEMO_PORT}).`);
  console.log(`Its repos and data are in ${demo.root}`);
  console.log('Run the tour with: pnpm demo:drive');
  console.log('Quit the app from its tray icon, or press Ctrl+C here, to stop and clean up.');
  while (demoAlive(demo)) await sleep(500);
} catch (err) {
  console.error(err.message);
  process.exitCode = 1;
} finally {
  await stopDemo(demo);
}
