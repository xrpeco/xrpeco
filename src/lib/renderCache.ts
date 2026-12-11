/**
 * A rendered document that depends only on the request's origin (its `servers[0]`), rendered once and kept for the
 * isolate's life. A Worker reuses one isolate across many requests, so this skips re-serializing a large spec or its
 * Markdown on every hit. The small recency list bounds the map when preview origins differ from production.
 */
export const renderPerOrigin = <T>(render: (origin: string) => T, limit = 8) => {
  const cache = new Map<string, T>();

  return (origin: string): T => {
    const hit = cache.get(origin);

    if (hit !== undefined) {
      // Refresh recency, so a busy origin is not evicted by a stream of one-off previews.
      cache.delete(origin);
      cache.set(origin, hit);

      return hit;
    }

    const value = render(origin);
    cache.set(origin, value);

    if (cache.size > limit) {
      const oldest = cache.keys().next().value;

      if (oldest !== undefined) {
        cache.delete(oldest);
      }
    }

    return value;
  };
};
