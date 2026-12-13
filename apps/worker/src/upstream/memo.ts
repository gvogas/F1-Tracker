import type { UpstreamClient } from "./client.js";

/**
 * Wraps a client so identical GETs (path + query) are fetched once for the wrapper's
 * lifetime. Failures are not cached. Callers must treat results as read-only.
 * Lifetime policy: the backfill uses one wrapper per run (season reference lists and
 * round results are re-read for every session); the scheduled worker creates one per
 * job batch so data is never served stale across jobs.
 */
export function memoizeClient(client: UpstreamClient): UpstreamClient {
  const cache = new Map<string, Promise<unknown>>();
  return {
    get<T>(
      path: string,
      query: Record<string, string | number | undefined>,
      schema: Parameters<UpstreamClient["get"]>[2],
    ): Promise<T> {
      const key = `${path}?${JSON.stringify(Object.entries(query).sort(([a], [b]) => (a < b ? -1 : 1)))}`;
      let hit = cache.get(key);
      if (!hit) {
        hit = client.get(path, query, schema);
        cache.set(key, hit);
        hit.catch(() => cache.delete(key));
      }
      return hit as Promise<T>;
    },
  };
}
