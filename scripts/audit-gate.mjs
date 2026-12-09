// The dependency advisory gate (#320): runs `pnpm audit --json` and exits non-zero when it finds an
// advisory not accepted in scripts/audit-check.mjs, or gives no report. pnpm update-app runs it
// before each release, and the Dependency review workflow on every pull request.
import { spawnSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { unacceptedAdvisories } from './audit-check.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

// pnpm audit exits non-zero whenever it finds any advisory, so only its output counts.
console.log('> pnpm audit --json');
const audit = spawnSync('pnpm audit --json', { cwd: root, encoding: 'utf8', shell: true });
let open;
try {
  open = unacceptedAdvisories(audit.stdout);
} catch {
  console.error(`pnpm audit gave no report.\n${audit.stderr || audit.stdout}`);
  process.exit(1);
}
if (open.length > 0) {
  console.error('pnpm audit found advisories not checked yet:');
  for (const a of open) {
    console.error(`  ${a.severity} ${a.id} ${a.module}: ${a.title}`);
    // An accepted id still listed here was found on a path it was not checked on (#367).
    for (const p of a.paths ?? []) console.error(`    on ${p}`);
  }
  console.error(
    'Update the dependency, or once it is shown unreachable, accept it in scripts/audit-check.mjs and CONTRIBUTING.md.',
  );
  process.exit(1);
}
console.log('No advisories beyond the accepted ones.');
