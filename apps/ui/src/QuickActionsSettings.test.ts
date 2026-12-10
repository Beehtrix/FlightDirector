import { describe, expect, it } from 'vitest';
import { withQuickAction } from './QuickActionsSettings';

describe('withQuickAction', () => {
  const own = [{ name: 'Standup', prompt: 'Write my standup.' }];

  it('adds one, or changes one in place, trimmed', () => {
    expect(withQuickAction(own, { name: ' Review ', prompt: ' Review {flight}. ' }, null)).toEqual([
      ...own,
      { name: 'Review', prompt: 'Review {flight}.' },
    ]);
    expect(withQuickAction(own, { name: 'Standup', prompt: 'Shorter.' }, 0)).toEqual([
      { name: 'Standup', prompt: 'Shorter.' },
    ]);
  });

  it('needs a name and a prompt, and a name no other quick action has', () => {
    expect(withQuickAction(own, { name: ' ', prompt: 'x' }, null)).toMatch(/needs a name/);
    expect(withQuickAction(own, { name: 'x', prompt: '' }, null)).toMatch(/needs a name/);
    expect(withQuickAction(own, { name: 'standup', prompt: 'x' }, null)).toMatch(/already/);
    // A built-in one's name is taken too.
    expect(withQuickAction(own, { name: 'What needs me?', prompt: 'x' }, null)).toMatch(/already/);
  });
});

describe('a quick action of your own and its group', () => {
  it('keeps the group picked for it, and none means Yours', () => {
    expect(
      withQuickAction([], { name: 'Triage mine', prompt: 'Triage.', group: 'Issues' }, null),
    ).toEqual([{ name: 'Triage mine', prompt: 'Triage.', group: 'Issues' }]);
    expect(withQuickAction([], { name: 'Mine', prompt: 'Do it.' }, null)).toEqual([
      { name: 'Mine', prompt: 'Do it.' },
    ]);
  });
});
