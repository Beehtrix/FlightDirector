import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import type { IncomingHttpHeaders } from 'node:http';

export function generateToken(): string {
  return randomBytes(32).toString('hex');
}

/** Constant-time comparison. Hashing first makes both sides the same length. */
export function tokensMatch(expected: string, actual: string | null): boolean {
  if (actual === null) return false;
  const a = createHash('sha256').update(expected).digest();
  const b = createHash('sha256').update(actual).digest();
  return timingSafeEqual(a, b);
}

/**
 * Read the token from `Authorization: Bearer <token>` or, for WebSocket upgrades from a browser
 * (which cannot set headers), the `token` query parameter.
 */
export function requestToken(headers: IncomingHttpHeaders, url: string | undefined): string | null {
  const auth = headers.authorization;
  if (auth?.startsWith('Bearer ')) return auth.slice('Bearer '.length);
  if (!url) return null;
  return new URL(url, 'http://127.0.0.1').searchParams.get('token');
}
