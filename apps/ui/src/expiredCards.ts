import { type FlightInfo, PERMISSION_HOLD_MS, type PermissionCard } from '@fd/shared';

/**
 * A little early, since the push that drops the card comes after the daemon lets go, and a clock
 * read a moment before it must not miss one.
 */
const SLACK_MS = 5_000;

/**
 * The cards in `before` that are gone from `after` because the daemon's hold ran out (#249): an
 * answer, in the app or in the tile, ends a card well before that.
 */
export function timedOutCards(
  before: readonly PermissionCard[],
  after: readonly PermissionCard[],
  now: number,
): PermissionCard[] {
  const still = new Set(after.map((c) => c.id));
  return before.filter((c) => !still.has(c.id) && now - c.askedAt >= PERMISSION_HOLD_MS - SLACK_MS);
}

/**
 * The timed-out cards worth saying something about: the newest of each flight that still needs
 * you in the same stretch the card was asked in. Once it leaves needs-you (the tile was answered,
 * the turn ended, it exited) its card is history, even if it needs you again later.
 */
export function waitingInTile(
  expired: readonly PermissionCard[],
  flights: readonly FlightInfo[],
): PermissionCard[] {
  const byId = new Map(flights.map((f) => [f.id, f]));
  const newest = new Map<string, PermissionCard>();
  for (const card of expired) {
    const flight = byId.get(card.flightId);
    if (flight?.status !== 'needs-you' || flight.statusSince > card.askedAt) continue;
    const seen = newest.get(card.flightId);
    if (!seen || seen.askedAt < card.askedAt) newest.set(card.flightId, card);
  }
  return [...newest.values()];
}
