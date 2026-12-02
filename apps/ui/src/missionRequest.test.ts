import type { SavedLaunch } from '@fd/shared';
import { describe, expect, it } from 'vitest';
import {
  CREW_GOAL,
  EMPTY_MISSION,
  formFromRequest,
  type MissionForm,
  missionFromSavedConstellation,
  missionRequest,
  parseOwns,
  withDefaults,
} from './missionRequest';

const form = (over: Partial<MissionForm> = {}): MissionForm => ({
  ...EMPTY_MISSION,
  repo: 'D:\\My Work\\shop',
  goal: 'Add refunds.',
  ...over,
});

describe('missionRequest', () => {
  it('needs a repo and a goal, and sends only what was filled in', () => {
    expect(missionRequest(form({ repo: null }))).toMatch(/Choose the repo/);
    expect(missionRequest(form({ goal: '  ' }))).toMatch(/Say what the crew should do/);
    expect(missionRequest(form())).toEqual({ repo: 'D:\\My Work\\shop', goal: 'Add refunds.' });
    expect(
      missionRequest(
        form({
          name: ' Refunds ',
          base: 'develop',
          mode: 'acceptEdits',
          model: 'opus',
          cap: '4',
          testCommand: 'pnpm test',
          instructions: 'Keep it small.',
        }),
      ),
    ).toEqual({
      repo: 'D:\\My Work\\shop',
      goal: 'Add refunds.',
      name: 'Refunds',
      base: 'develop',
      args: ['--permission-mode', 'acceptEdits', '--model', 'opus'],
      cap: 4,
      testCommand: 'pnpm test',
      instructions: 'Keep it small.',
    });
  });

  it('checks the member cap', () => {
    expect(missionRequest(form({ cap: '0' }))).toMatch(/from 1 to 12/);
    expect(missionRequest(form({ cap: '13' }))).toMatch(/from 1 to 12/);
    expect(missionRequest(form({ cap: '2.5' }))).toMatch(/from 1 to 12/);
  });

  it('sends a written crew as an approved plan, with a default goal', () => {
    const crew = [
      { key: 1, name: 'api', task: 'Add the endpoint.', owns: 'src/api, src/routes/refunds.ts' },
      { key: 2, name: 'docs', task: 'Document it.', owns: '' },
    ];
    expect(missionRequest(form({ goal: '', writeCrew: true, crew }))).toEqual({
      repo: 'D:\\My Work\\shop',
      goal: CREW_GOAL,
      crew: {
        summary: 'Written by you.',
        members: [
          { name: 'api', task: 'Add the endpoint.', owns: ['src/api', 'src/routes/refunds.ts'] },
          { name: 'docs', task: 'Document it.', owns: [] },
        ],
      },
    });
    expect(missionRequest(form({ writeCrew: true, crew: [] }))).toMatch(/Add a member/);
    expect(
      missionRequest(form({ writeCrew: true, crew: [{ ...crew[0], task: '' } as never] })),
    ).toBe('Give api a task.');
    expect(
      missionRequest(
        form({ writeCrew: true, crew: [crew[0], { ...crew[1], name: 'API' }] as never }),
      ),
    ).toMatch(/its own name/);
    expect(missionRequest(form({ writeCrew: true, crew, cap: '1' }))).toMatch(/more than Members/);
  });

  it('splits owned files on commas and lines', () => {
    expect(parseOwns(' a.ts,\nsrc/**\n\n, b ')).toEqual(['a.ts', 'src/**', 'b']);
  });
});

describe('missionFromSavedConstellation', () => {
  it('opens a saved constellation as a mission with its crew written', () => {
    const saved: SavedLaunch = {
      name: 'Checkout',
      constellation: { name: 'Checkout rework', base: 'develop', brief: 'Stay in your lane.' },
      flights: [
        {
          name: 'api',
          repoPath: 'D:\\shop',
          prompt: 'Add the endpoint.',
          claudeArgs: ['--permission-mode', 'acceptEdits'],
          worktree: { branch: 'constellation/checkout-rework/api', base: 'develop' },
        },
        { name: 'web', repoPath: 'D:\\shop', prompt: 'Build the form.' },
      ],
    };
    let key = 0;
    const f = missionFromSavedConstellation(saved, () => ++key);
    expect(f).toMatchObject({
      repo: 'D:\\shop',
      name: 'Checkout rework',
      base: 'develop',
      mode: 'acceptEdits',
      instructions: 'Stay in your lane.',
      writeCrew: true,
    });
    expect(f.crew.map((m) => [m.key, m.name, m.task])).toEqual([
      [1, 'api', 'Add the endpoint.'],
      [2, 'web', 'Build the form.'],
    ]);
  });
});

describe('formFromRequest', () => {
  it('reopens a saved mission as it was filled in', () => {
    let key = 0;
    const f = form({
      name: 'Refunds',
      base: 'develop',
      mode: 'auto',
      model: 'opus',
      cap: '3',
      testCommand: 'pnpm test',
      instructions: 'Small.',
      writeCrew: true,
      crew: [{ key: 9, name: 'api', task: 'Endpoint.', owns: 'src/api, docs' }],
    });
    const req = missionRequest(f);
    if (typeof req === 'string') throw new Error(req);
    expect(formFromRequest(req, () => ++key)).toEqual({ ...f, crew: [{ ...f.crew[0], key: 1 }] });
    // A written crew's default goal stays out of the box.
    const crewOnly = missionRequest({ ...f, goal: '' });
    if (typeof crewOnly === 'string') throw new Error(crewOnly);
    expect(formFromRequest(crewOnly, () => 1).goal).toBe('');
  });
});

describe('withDefaults', () => {
  it('fills only the fields still empty with the Settings defaults', () => {
    expect(withDefaults(form(), { cap: 3, mode: 'auto', model: 'opus' })).toMatchObject({
      cap: '3',
      mode: 'auto',
      model: 'opus',
    });
    expect(withDefaults(form({ mode: 'plan' }), { mode: 'auto' }).mode).toBe('plan');
    expect(withDefaults(form(), undefined)).toEqual(form());
  });
});
