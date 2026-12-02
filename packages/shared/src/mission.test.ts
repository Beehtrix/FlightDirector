import { describe, expect, it } from 'vitest';
import { Settings } from './hotkeys.js';
import {
  braceAlternatives,
  directorBrief,
  globMatches,
  memberBrief,
  missionName,
  ownedKey,
  ownerOf,
  ownsPath,
  planOwners,
  planProblem,
} from './mission.js';
import {
  CreateMissionRequest,
  MAX_MEMBER_CAP,
  MissionPlan,
  OwnedPath,
  SavedLaunch,
} from './protocol.js';

describe('ownership', () => {
  it('matches files, folders, and globs, in any case and with either slash', () => {
    expect(ownsPath('src/routes/login.ts', 'src\\Routes\\Login.ts')).toBe(true);
    expect(ownsPath('src/routes', 'src/routes/login.ts')).toBe(true);
    expect(ownsPath('src/routes/', 'src/routes/deep/a.ts')).toBe(true);
    expect(ownsPath('src/route', 'src/routes/login.ts')).toBe(false);
    expect(ownsPath('src/*.ts', 'src/a.ts')).toBe(true);
    expect(ownsPath('src/*.ts', 'src/deep/a.ts')).toBe(false);
    expect(ownsPath('src/**/*.ts', 'src/a.ts')).toBe(true);
    expect(ownsPath('src/**/*.ts', 'src/deep/er/a.ts')).toBe(true);
    expect(ownsPath('web/**', 'web/form/RefundForm.tsx')).toBe(true);
    expect(ownsPath('docs/?.md', 'docs/a.md')).toBe(true);
    expect(ownsPath('a+b.ts', 'a+b.ts')).toBe(true);
    expect(ownedKey('./src//x/')).toBe('src//x');
  });

  it('matches globs as the regex it replaced did, for every short glob and path', () => {
    // The old matcher: the glob as a regex.
    const regex = (glob: string) => {
      const body = glob
        .replace(/[.+^${}()|[\]\\]/g, '\\$&')
        .replace(/\*\*\/|\*\*|\*|\?/g, (w) =>
          w === '**/' ? '(?:.*/)?' : w === '**' ? '.*' : w === '*' ? '[^/]*' : '[^/]',
        );
      return new RegExp(`^${body}$`);
    };
    const words = (alphabet: string, max: number) => {
      let all = [''];
      let last = [''];
      for (let i = 0; i < max; i++) {
        last = last.flatMap((w) => [...alphabet].map((c) => w + c));
        all = all.concat(last);
      }
      return all;
    };
    const targets = words('ab/', 5);
    const wrong: string[] = [];
    for (const glob of words('a*?/', 5)) {
      const re = regex(glob);
      for (const target of targets) {
        if (globMatches(glob, target) !== re.test(target)) wrong.push(`${glob} on ${target}`);
      }
    }
    expect(wrong).toEqual([]);
    expect(globMatches('a.b', 'axb')).toBe(false);
    expect(globMatches('**/[id].tsx', 'app/users/[id].tsx')).toBe(true);
  });

  it('matches a glob with many wildcards at once, where a regex backtracked for minutes', () => {
    const started = performance.now();
    expect(ownsPath(`${'*a'.repeat(120)}b`, `${'a'.repeat(1000)}c`)).toBe(false);
    expect(ownsPath(`${'**/'.repeat(80)}x.ts`, `${'a/'.repeat(400)}y.ts`)).toBe(false);
    expect(ownsPath(`${'**/'.repeat(80)}x.ts`, `${'a/'.repeat(400)}x.ts`)).toBe(true);
    expect(performance.now() - started).toBeLessThan(2000);
  });

  it('reads {a,b} as alternatives, and a brace pair without a comma as text', () => {
    expect(ownsPath('src/**/*.{ts,tsx}', 'src/ui/App.tsx')).toBe(true);
    expect(ownsPath('src/**/*.{ts,tsx}', 'src/a.ts')).toBe(true);
    expect(ownsPath('src/**/*.{ts,tsx}', 'src/a.css')).toBe(false);
    expect(ownsPath('{apps,packages}/ui', 'packages/ui/src/x.ts')).toBe(true);
    expect(ownsPath('{apps,packages}/ui', 'scripts/ui/x.ts')).toBe(false);
    expect(ownsPath('a/{b,c{d,e}}.ts', 'a/ce.ts')).toBe(true);
    expect(ownsPath('a/{b,c{d,e}}.ts', 'a/c.ts')).toBe(false);
    expect(ownsPath('app/{slug}/page.tsx', 'app/{slug}/page.tsx')).toBe(true);
    expect(braceAlternatives('x.{a,b}').sort()).toEqual(['x.a', 'x.b']);
    // Bounded: groups that would pass 64 paths stay text, and matching stays quick.
    const many = '{a,b}'.repeat(50);
    const started = performance.now();
    expect(braceAlternatives(many).length).toBeLessThanOrEqual(64);
    expect(ownsPath(many, 'a'.repeat(50))).toBe(false);
    expect(performance.now() - started).toBeLessThan(2000);
    // The most specific owner is the alternative that matched, not the whole pattern's length.
    const owners = [
      { path: '{src,packages/shared/src/protocol.ts,docs}', member: 'wide' },
      { path: 'src/routes', member: 'web' },
    ];
    expect(ownerOf('src/routes/login.ts', owners)).toBe('web');
  });

  it('reads "." parts as the folder they are in, and "." alone as the whole repo', () => {
    expect(ownedKey('./src/./x')).toBe('src/x');
    expect(ownsPath('./src/x', 'src/x/a.ts')).toBe(true);
    expect(ownsPath('.\\src\\*.ts', 'src/a.ts')).toBe(true);
    expect(ownsPath('.', 'README.md')).toBe(true);
    expect(ownsPath('./', 'src/deep/a.ts')).toBe(true);
    expect(ownsPath('.env', 'README.md')).toBe(false);
    expect(ownsPath('.env', '.env')).toBe(true);
    const owners = [
      { path: '.', member: 'everything' },
      { path: 'docs', member: 'docs' },
    ];
    expect(ownerOf('docs/a.md', owners)).toBe('docs');
    expect(ownerOf('src/a.ts', owners)).toBe('everything');
  });

  it('gives a file to the most specific owner, or nobody', () => {
    const owners = [
      { path: 'src/**', member: 'api' },
      { path: 'src/routes/login.ts', member: 'web' },
      { path: 'docs', member: 'docs' },
    ];
    expect(ownerOf('src/routes/login.ts', owners)).toBe('web');
    expect(ownerOf('src/refunds.ts', owners)).toBe('api');
    expect(ownerOf('docs/refunds.md', owners)).toBe('docs');
    expect(ownerOf('README.md', owners)).toBeNull();
  });

  it('lists a plan as owners, and checks owned paths stay inside the repo', () => {
    const plan = MissionPlan.parse({
      members: [
        { name: 'api', task: 'Endpoint.', owns: ['src/api'] },
        { name: 'web', task: 'Form.', owns: ['web/**', 'src/routes/login.ts'] },
        { name: 'docs', task: 'Docs.' },
      ],
    });
    expect(planOwners(plan)).toEqual([
      { path: 'src/api', member: 'api' },
      { path: 'web/**', member: 'web' },
      { path: 'src/routes/login.ts', member: 'web' },
    ]);
    expect(OwnedPath.safeParse('C:\\x').success).toBe(false);
    expect(OwnedPath.safeParse('/etc').success).toBe(false);
    expect(OwnedPath.safeParse('src/../x').success).toBe(false);
    expect(
      MissionPlan.safeParse({
        members: [
          { name: 'A', task: 't' },
          { name: 'a', task: 't' },
        ],
      }).success,
    ).toBe(false);
  });
});

describe('missions', () => {
  it('names a mission from the first words of its goal', () => {
    expect(missionName('Add refunds: the API, the form, and the docs.')).toBe(
      'Add refunds the API the',
    );
    expect(missionName('!!!')).toBe('Mission');
  });

  it('validates a mission request', () => {
    expect(CreateMissionRequest.safeParse({ repo: 'D:\\shop', goal: 'Add refunds.' }).success).toBe(
      true,
    );
    expect(CreateMissionRequest.safeParse({ repo: 'D:\\shop', goal: ' ' }).success).toBe(false);
    expect(CreateMissionRequest.safeParse({ repo: 'D:\\shop', goal: 'x', cap: 13 }).success).toBe(
      false,
    );
  });

  it('briefs the Director with its branch, cap, rules, and the goal last', () => {
    const brief = directorBrief({
      name: 'Refund Work',
      base: 'main',
      goal: 'Add refunds.',
      cap: 4,
      testCommand: 'pnpm test',
      instructions: 'Keep it small.',
    });
    expect(brief).toContain('constellation/refund-work/landing, cut from main');
    expect(brief).toContain('at most 4');
    expect(brief).toContain('`pnpm test`');
    expect(brief).toContain('never push');
    expect(brief).toContain('From the user: Keep it small.');
    expect(brief.trimEnd().endsWith('The goal: Add refunds.')).toBe(true);
  });

  it('briefs a member with its branch, what it owns, and its task last', () => {
    const ctx = { name: 'Refund Work', base: 'main', goal: 'g', cap: 6 };
    const brief = memberBrief(ctx, { name: 'web', task: 'Build the form.', owns: ['web/**'] });
    expect(brief).toContain('constellation/refund-work/web');
    expect(brief).toContain('You own: web/**.');
    expect(brief.trimEnd().endsWith('Your task: Build the form.')).toBe(true);
    expect(memberBrief(ctx, { name: 'x', task: 't', owns: [] })).toContain(
      'You own no files outright',
    );
  });
});

describe('saved missions and mission defaults', () => {
  it('saves a mission with no flights, but not an empty launch', () => {
    const mission = { repo: 'D:shop', goal: 'Add refunds.' };
    expect(SavedLaunch.safeParse({ name: 'Refunds', flights: [], mission }).success).toBe(true);
    expect(SavedLaunch.safeParse({ name: 'Nothing', flights: [] }).success).toBe(false);
  });

  it('checks mission defaults in Settings', () => {
    expect(Settings.safeParse({ missionDefaults: { cap: 4, mode: 'auto' } }).success).toBe(true);
    // The schema's own limit is the member cap (it cannot import it: protocol.ts imports hotkeys.ts).
    expect(Settings.safeParse({ missionDefaults: { cap: MAX_MEMBER_CAP } }).success).toBe(true);
    expect(Settings.safeParse({ missionDefaults: { cap: MAX_MEMBER_CAP + 1 } }).success).toBe(
      false,
    );
    expect(Settings.safeParse({ missionDefaults: { mode: 'bypassPermissions' } }).success).toBe(
      false,
    );
  });
});

describe('planProblem', () => {
  const plan = (...names: string[]) => ({
    summary: '',
    members: names.map((name) => ({ name, task: 'Do it.', owns: [] })),
  });

  it('wants a branch and a folder of its own for every member', () => {
    expect(planProblem(plan('api', 'web', 'docs'))).toBeNull();
    expect(planProblem(plan('api v1', 'API-v1'))).toMatch(/api v1 and API-v1 would share a branch/);
    // "landing" becomes landing-member, so the two collide.
    expect(planProblem(plan('landing', 'landing-member'))).toMatch(/share a branch/);
    expect(planProblem(plan('api', ' Director '))).toMatch(/Flight Director/);
  });
});
