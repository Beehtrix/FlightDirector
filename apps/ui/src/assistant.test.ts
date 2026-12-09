import type { FlightInfo } from '@fd/shared';
import { describe, expect, it } from 'vitest';
import { assistantOf, assistantRowState, withoutAssistant } from './assistant';

const flight = (id: string, more: Partial<FlightInfo> = {}) => ({ id, ...more }) as FlightInfo;

describe('the Assistant among the flights', () => {
  it("is found by its role and left out of the user's own flights", () => {
    const a = flight('a');
    const helper = flight('h', { role: 'assistant' });
    const director = flight('d', { role: 'director' });
    expect(assistantOf([a, helper, director])).toBe(helper);
    expect(assistantOf([a, director])).toBeNull();
    expect(withoutAssistant([a, helper, director])).toEqual([a, director]);
    // The same array when there is nothing to leave out, so nothing re-renders for it.
    const own = [a, director];
    expect(withoutAssistant(own)).toBe(own);
  });

  it('says what its pinned row shows', () => {
    const running = { exit: null };
    const exited = { exit: { exitCode: 0 } };
    expect(assistantRowState({ enabled: false, flight: running, signedOut: false })).toBe('off');
    expect(assistantRowState({ enabled: true, flight: running, signedOut: true })).toBe('running');
    expect(assistantRowState({ enabled: true, flight: exited, signedOut: false })).toBe('stopped');
    expect(assistantRowState({ enabled: true, flight: null, signedOut: true })).toBe('signedOut');
    expect(assistantRowState({ enabled: true, flight: null, signedOut: false })).toBe('notStarted');
  });
});
