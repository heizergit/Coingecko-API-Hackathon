import "server-only";

// Small in-memory cache for upstream API calls.
// We do not use Next's fetch data cache here: it stored some CoinGecko pool responses with corrupted
// bytes (served stale on the next request → JSON parse errors). This cache keeps parsed results instead,
// and also merges concurrent requests for the same key into one upstream call.

const store = new Map<string, { at: number; value: Promise<unknown> }>();

export function memo<T>(key: string, ttlSeconds: number, load: () => Promise<T>): Promise<T> {
  const hit = store.get(key);
  if (hit && Date.now() - hit.at < ttlSeconds * 1000) return hit.value as Promise<T>;
  const value = load();
  store.set(key, { at: Date.now(), value });
  value.catch(() => {
    if (store.get(key)?.value === value) store.delete(key);
  });
  return value;
}
