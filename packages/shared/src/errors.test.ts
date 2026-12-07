import { describe, expect, it } from 'vitest';
import { errorText } from './errors.js';

describe('errorText', () => {
  it("gives an Error's message, and anything else as text", () => {
    expect(errorText(new Error('boom'))).toBe('boom');
    expect(errorText(new TypeError('bad type'))).toBe('bad type');
    expect(errorText('plain')).toBe('plain');
    expect(errorText(404)).toBe('404');
    expect(errorText(undefined)).toBe('undefined');
  });
});
