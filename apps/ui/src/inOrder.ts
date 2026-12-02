// Small helpers for requests whose order matters: saves that must reach the daemon in the order
// they were made, and reads where only the answer to the latest request counts.

/**
 * A queue for saves of one thing (settings, layouts): each starts when the one before it has
 * ended, so an earlier save never reaches the daemon after a later one and overwrites it. A save
 * that fails does not hold up the next; its own promise still rejects.
 */
export function saveQueue(): <T>(save: () => Promise<T>) => Promise<T> {
  let last: Promise<unknown> = Promise.resolve();
  return (save) => {
    const result = last.then(save);
    last = result.catch(() => undefined);
    return result;
  };
}

/**
 * For reads that can be asked for again before the first answer is back (a folder listed twice):
 * `begin(key)` marks a new request for `key` and returns a check that is true only while that
 * request is still the latest for it, so an older answer arriving late is dropped.
 */
export function latestOnly<K>(): (key: K) => () => boolean {
  const latest = new Map<K, number>();
  return (key) => {
    const mine = (latest.get(key) ?? 0) + 1;
    latest.set(key, mine);
    return () => latest.get(key) === mine;
  };
}
