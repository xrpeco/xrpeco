/** `src/sw.ts` adds this to an answer it serves from its saved copy: the HTTP date that copy was fetched at. */
export const SAVED_AT_HEADER = 'x-saved-at';

/** When the copy behind this answer was fetched (ms), or null for an answer that came from the network. */
export const savedAt = (response: Response): number | null => {
  // Offline, an answer without the worker's stamp came from the browser's own HTTP cache (`/api/news` may be reused
  // for a few minutes): the worker never sees that as a failure, and it is a saved copy all the same.
  const stamp =
    response.headers.get(SAVED_AT_HEADER) ??
    (globalThis.navigator?.onLine === false ? response.headers.get('date') : null);

  const at = Date.parse(stamp ?? '');

  return Number.isNaN(at) ? null : at;
};
