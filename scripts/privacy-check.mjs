// pnpm verify's personal-details check (#209): no real email address and no real user's home
// folder in a tracked file. Examples use example.com addresses and the fictional user Jane.
// Run as a script, it checks every tracked text file and exits 1 naming each finding.
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

/** Domains an address may use: examples, git's own ssh user, and fixed no-reply addresses. */
const EMAIL_DOMAINS = [
  /(^|\.)example\.(com|org|net|co\.uk)$/,
  /^users\.noreply\.github\.com$/,
  /^github\.com$/,
];
const EMAIL_LOCALS = new Set(['git', 'noreply']);

/** User names a home folder may use: the fictional Jane, and placeholders. */
const USERS = new Set([
  'jane',
  'jane doe',
  'jane%20doe',
  'jane.doe',
  'janedo~1',
  'zoë',
  '...',
  'me',
  'you',
  'user',
  '<you>',
  '<user>',
  '%username%',
  '$env:username',
]);

const EMAIL = /[A-Za-z0-9._%+-]+@([A-Za-z0-9-]+\.)+[A-Za-z]{2,}/g;
// C:\Users\name, C:/Users/name, and doubled backslashes as in JSON or a JS string; /home/name and
// /Users/name. The name runs to the next separator or quote; a space ends it except in "Jane Doe".
// A separator is any run of slashes and backslashes, one character class, so it never backtracks.
const HOME =
  /(?:[A-Za-z]:[\\/]+Users|(?<![\w.])\/(?:Users|home))[\\/]+(Jane Doe|[^\\/\s'"`)<>,;]+|<[^>]+>)/gi;

/** Each real-looking email address and home folder in `text`, as `{ line, match }`. */
export function findPersonalDetails(text) {
  const found = [];
  const lines = text.split('\n');
  lines.forEach((line, i) => {
    for (const m of line.matchAll(EMAIL)) {
      const [local, domain] = [
        m[0].slice(0, m[0].lastIndexOf('@')),
        m[0].slice(m[0].lastIndexOf('@') + 1),
      ];
      const ok =
        EMAIL_LOCALS.has(local.toLowerCase()) ||
        EMAIL_DOMAINS.some((d) => d.test(domain.toLowerCase())) ||
        // userinfo in a URL (https://token@github.com/...) is not an address
        line.slice(0, m.index).endsWith('://');
      if (!ok) found.push({ line: i + 1, match: m[0] });
    }
    for (const m of line.matchAll(HOME)) {
      if (!USERS.has(m[1].toLowerCase())) found.push({ line: i + 1, match: m[0] });
    }
  });
  return found;
}

/**
 * Files left out: the lockfile (package metadata only), and this check and its tests, which hold
 * made-up addresses and folders on purpose.
 */
const SKIP = new Set([
  'pnpm-lock.yaml',
  'scripts/privacy-check.mjs',
  'scripts/privacy-check.test.mjs',
]);

/** Tracked files, less SKIP; binary ones are left out when read. */
function trackedTextFiles(root) {
  return execFileSync('git', ['ls-files', '-z'], { cwd: root, encoding: 'utf8' })
    .split('\0')
    .filter((f) => f && !SKIP.has(f));
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
  let count = 0;
  for (const file of trackedTextFiles(root)) {
    let buf;
    try {
      buf = readFileSync(path.join(root, file));
    } catch {
      continue; // deleted but not yet staged
    }
    if (buf.includes(0)) continue;
    for (const f of findPersonalDetails(buf.toString('utf8'))) {
      // Only the start of a finding is printed, so the check never repeats one in full.
      console.error(`${file}:${f.line}: ${f.match.slice(0, 6)}****`);
      count++;
    }
  }
  if (count > 0) {
    console.error(
      `${count} possible personal detail(s). Use an example.com address or the fictional user Jane, or allow a placeholder in scripts/privacy-check.mjs.`,
    );
    process.exit(1);
  }
  console.log('privacy check: no personal details in tracked files');
}
