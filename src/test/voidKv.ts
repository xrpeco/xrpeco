// Factory for `vi.mock('void/kv', () => import('./voidKv.ts'))`: an in-memory KV namespace behind the client the app
// imports. Values are kept as void/kv keeps them, as JSON text parsed again on the way out (text that is not JSON comes
// back as it is), and a key put with `ttl` or `expiration` is gone once that time passes on the (fakeable) clock.
const entries = new Map<string, { expiresAt: number; text: string }>();

const expiresAt = (options?: { expiration?: number; ttl?: number }) =>
  options?.ttl
    ? Date.now() + options.ttl * 1000
    : options?.expiration
      ? options.expiration * 1000
      : Infinity;

/** The stored text by key, for a test that sets up or reads KV state directly. */
export const kvStore = {
  clear: () => entries.clear(),
  get: (key: string) => entries.get(key)?.text,
  set: (key: string, text: string) => void entries.set(key, { expiresAt: Infinity, text }),
};

export const kv = {
  get: async (key: string) => {
    const entry = entries.get(key);

    if (!entry || entry.expiresAt <= Date.now()) {
      return null;
    }

    try {
      return JSON.parse(entry.text);
    } catch {
      return entry.text;
    }
  },
  put: async (key: string, value: unknown, options?: { expiration?: number; ttl?: number }) =>
    void entries.set(key, { expiresAt: expiresAt(options), text: JSON.stringify(value) }),
};
