import { describe, expect, it } from 'vitest';
import {
  launchNeedsUser,
  missionNeedsUser,
  modeNeedsUser,
  promptRefusal,
  riskyFolder,
} from './assistant-limits.js';

const HOME = 'C:\\Users\\Jane Doe';

describe('the Assistant limits', () => {
  it('needs the user for a mode looser than their default, never for none or plan', () => {
    for (const fine of [undefined, 'plan'] as const) {
      expect(modeNeedsUser(fine, undefined)).toBe(false);
      expect(modeNeedsUser(fine, 'plan')).toBe(false);
    }
    // A flight has no default in Settings: any mode it names is the Assistant's own choice.
    for (const mode of ['manual', 'acceptEdits', 'auto'] as const) {
      expect([mode, modeNeedsUser(mode, undefined)]).toEqual([mode, true]);
    }
    expect(modeNeedsUser('acceptEdits', 'acceptEdits')).toBe(false);
    expect(modeNeedsUser('manual', 'acceptEdits')).toBe(false);
    expect(modeNeedsUser('auto', 'acceptEdits')).toBe(true);
    expect(modeNeedsUser('manual', 'plan')).toBe(true);
  });

  it.runIf(process.platform === 'win32')(
    'needs the user for a whole drive, a whole share, or the home folder, however it is written',
    () => {
      for (const risky of [
        'C:\\',
        'c:/',
        'C:',
        'D:\\\\',
        'C:\\Windows\\..',
        '\\\\server\\share',
        '\\\\server\\share\\',
        HOME,
        'c:\\users\\jane doe\\',
        'C:/Users/Jane Doe',
        'C:\\Users\\Jane Doe\\work\\..',
      ]) {
        expect([risky, riskyFolder(risky, HOME) !== null]).toEqual([risky, true]);
      }
      for (const fine of [
        'C:\\Users\\Jane Doe\\work\\shop',
        'D:\\repos\\api',
        '\\\\server\\share\\repo',
        'C:\\Users\\Jane Doe 2',
      ]) {
        expect([fine, riskyFolder(fine, HOME)]).toEqual([fine, null]);
      }
    },
  );

  it.runIf(process.platform === 'win32')(
    'checks a launch row: its mode, folder, and extra folders',
    () => {
      const fine = { folder: 'D:\\repos\\api', addDirs: ['D:\\repos\\shared'] };
      expect(launchNeedsUser(fine, HOME)).toEqual([]);
      expect(launchNeedsUser({ ...fine, mode: 'plan' }, HOME)).toEqual([]);
      expect(launchNeedsUser({ ...fine, mode: 'auto' }, HOME)).toHaveLength(1);
      expect(launchNeedsUser({ folder: 'C:\\' }, HOME)).toHaveLength(1);
      expect(launchNeedsUser({ folder: HOME }, HOME)).toHaveLength(1);
      expect(launchNeedsUser({ ...fine, addDirs: ['D:\\'] }, HOME)).toHaveLength(1);
      expect(launchNeedsUser({ folder: 'C:\\', mode: 'auto', addDirs: [HOME] }, HOME)).toHaveLength(
        3,
      );
    },
  );

  it.runIf(process.platform === 'win32')('checks a mission against the mission default', () => {
    const repo = 'D:\\repos\\api';
    expect(missionNeedsUser({ repo }, undefined, HOME)).toEqual([]);
    expect(missionNeedsUser({ repo, mode: 'acceptEdits' }, 'acceptEdits', HOME)).toEqual([]);
    expect(missionNeedsUser({ repo, mode: 'auto' }, 'acceptEdits', HOME)).toHaveLength(1);
    expect(missionNeedsUser({ repo, mode: 'acceptEdits' }, undefined, HOME)).toHaveLength(1);
    expect(missionNeedsUser({ repo: HOME }, undefined, HOME)).toHaveLength(1);
  });

  it('types only a plain prompt, only into a flight waiting for one', () => {
    expect(promptRefusal('Run the tests.', 'idle', false)).toBeNull();
    expect(promptRefusal('Run the tests.', 'done', false)).toBeNull();
    for (const status of ['needs-you', 'starting', 'working', 'exited', 'error'] as const) {
      expect([status, promptRefusal('Run the tests.', status, false) !== null]).toEqual([
        status,
        true,
      ]);
    }
    expect(promptRefusal('yes', 'needs-you', false)).toMatch(/only they answer/);
    expect(promptRefusal('Run the tests.', 'idle', true)).toMatch(/ended/);
    for (const text of [
      '/permissions',
      '  /clear',
      '\n\n/model opus',
      '!rm -rf x',
      ' !dir',
      '#remember',
    ]) {
      expect([text, promptRefusal(text, 'idle', false) !== null]).toEqual([text, true]);
    }
    // Only the first character decides what Claude Code makes of it.
    expect(promptRefusal('Look at src/app.ts and fix #12!', 'idle', false)).toBeNull();
  });
});
