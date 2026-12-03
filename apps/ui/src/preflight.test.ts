import { describe, expect, it } from 'vitest';
import { preflightNotes } from './preflight';

describe('preflightNotes', () => {
  it('says nothing when nothing is missing', () => {
    expect(preflightNotes([])).toEqual([]);
  });

  it('has a line for each missing program, and calls gh optional', () => {
    const notes = preflightNotes(['claude', 'git', 'curl', 'gh']);
    expect(notes.map((n) => n.tool)).toEqual(['claude', 'git', 'curl', 'gh']);
    expect(notes[2]?.text).toContain('Send first prompt');
    expect(notes[3]?.text).toMatch(/^Optional:/);
    expect(notes.slice(0, 3).some((n) => n.text.includes('Optional'))).toBe(false);
  });
});
