import { z } from 'zod';

// Claude Code's sign-in (docs/SPEC.md, Signing in): what `claude auth status --json` reports,
// kept to what the board shows. Never a token, an email, or an organization.

/** A short word from Claude Code (`claude.ai`, `firstParty`): letters, digits, and `._-` only. */
const AuthWord = z
  .string()
  .max(32)
  .regex(/^[A-Za-z0-9._-]+$/);

export const SignInState = z.object({
  /** Whether the daemon could ask: false while it has not, or when `claude` could not answer. */
  known: z.boolean(),
  loggedIn: z.boolean(),
  /** How it is signed in (`claude.ai`, an API key), as Claude Code names it. */
  method: AuthWord.nullable(),
  /** Whose API it uses (`firstParty`, a cloud provider), as Claude Code names it. */
  provider: AuthWord.nullable(),
  /** When this sign-in ends and a new one is needed (ms since epoch), when Claude Code says. */
  expiresAt: z.number().int().nullable(),
});
export type SignInState = z.infer<typeof SignInState>;

/** Before the first check, or when `claude` is missing: the board shows nothing. */
export const SIGN_IN_UNKNOWN: SignInState = {
  known: false,
  loggedIn: false,
  method: null,
  provider: null,
  expiresAt: null,
};

/** How close to its end a sign-in turns amber. */
export const SIGN_IN_SOON_MS = 24 * 60 * 60 * 1000;

/**
 * How the board shows a sign-in: nothing (unknown), plain (ok), amber (soon: within
 * SIGN_IN_SOON_MS of its end), or red (now: not signed in, or ended), since a flight cannot work
 * until the user signs in.
 */
export type SignInLevel = 'unknown' | 'ok' | 'soon' | 'now';

export function signInLevel(state: SignInState, now: number): SignInLevel {
  if (!state.known) return 'unknown';
  if (!state.loggedIn) return 'now';
  if (state.expiresAt === null) return 'ok';
  const left = state.expiresAt - now;
  if (left <= 0) return 'now';
  return left <= SIGN_IN_SOON_MS ? 'soon' : 'ok';
}

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`;

/** "3 days", "5 h", "40 min": how long `ms` is, rounded down, at least a minute. */
export function timeLeft(ms: number): string {
  const minutes = Math.max(1, Math.floor(ms / 60_000));
  if (minutes < 60) return `${minutes} min`;
  const hours = Math.floor(minutes / 60);
  if (hours < 48) return `${hours} h`;
  return plural(Math.floor(hours / 24), 'day');
}

/** The board's words for a sign-in: "Sign-in good for 6 days", "Not signed in". */
export function signInText(state: SignInState, now: number): string {
  const level = signInLevel(state, now);
  if (level === 'unknown') return '';
  if (!state.loggedIn) return 'Not signed in';
  if (state.expiresAt === null) return 'Signed in';
  const left = state.expiresAt - now;
  if (left <= 0) return 'Sign-in ended';
  return level === 'soon'
    ? `Sign-in ends in ${timeLeft(left)}`
    : `Sign-in good for ${timeLeft(left)}`;
}
