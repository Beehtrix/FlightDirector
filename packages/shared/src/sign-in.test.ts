import { describe, expect, it } from 'vitest';
import {
  SIGN_IN_SOON_MS,
  SIGN_IN_UNKNOWN,
  type SignInState,
  signInLevel,
  signInText,
  timeLeft,
} from './sign-in.js';

const NOW = Date.UTC(2026, 11, 7, 12);
const HOUR = 60 * 60 * 1000;
const signedIn = (expiresAt: number | null): SignInState => ({
  known: true,
  loggedIn: true,
  method: 'claude.ai',
  provider: 'firstParty',
  expiresAt,
});

describe('signInLevel', () => {
  it('shows nothing until the daemon knows', () => {
    expect(signInLevel(SIGN_IN_UNKNOWN, NOW)).toBe('unknown');
    expect(signInText(SIGN_IN_UNKNOWN, NOW)).toBe('');
  });

  it('is red when not signed in, or once the sign-in has ended', () => {
    expect(signInLevel({ ...SIGN_IN_UNKNOWN, known: true }, NOW)).toBe('now');
    expect(signInLevel(signedIn(NOW), NOW)).toBe('now');
    expect(signInLevel(signedIn(NOW - 1), NOW)).toBe('now');
  });

  it('turns amber within a day of the end, and is plain before that', () => {
    expect(signInLevel(signedIn(NOW + 1), NOW)).toBe('soon');
    expect(signInLevel(signedIn(NOW + SIGN_IN_SOON_MS), NOW)).toBe('soon');
    expect(signInLevel(signedIn(NOW + SIGN_IN_SOON_MS + 1), NOW)).toBe('ok');
  });

  it('is plain with no end known', () => {
    expect(signInLevel(signedIn(null), NOW)).toBe('ok');
  });
});

describe('signInText', () => {
  it('says how long the sign-in is good for, or that it is not there', () => {
    expect(signInText(signedIn(NOW + 6 * 24 * HOUR + HOUR), NOW)).toBe('Sign-in good for 6 days');
    expect(signInText(signedIn(NOW + 5 * HOUR + 1000), NOW)).toBe('Sign-in ends in 5 h');
    expect(signInText(signedIn(null), NOW)).toBe('Signed in');
    expect(signInText(signedIn(NOW - HOUR), NOW)).toBe('Sign-in ended');
    expect(signInText({ ...SIGN_IN_UNKNOWN, known: true }, NOW)).toBe('Not signed in');
  });
});

describe('timeLeft', () => {
  it('rounds down to minutes, hours, or days, and never says less than a minute', () => {
    expect(timeLeft(0)).toBe('1 min');
    expect(timeLeft(40 * 60_000 + 59_000)).toBe('40 min');
    expect(timeLeft(47 * HOUR)).toBe('47 h');
    expect(timeLeft(48 * HOUR)).toBe('2 days');
  });
});
