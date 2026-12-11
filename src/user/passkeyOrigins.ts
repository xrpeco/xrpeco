/**
 * The origins a passkey ceremony may come from. `allowList` is `AUTH_ORIGINS`, comma-separated. Unset, the
 * request's own origin is trusted, which covers `vp dev`, `vp preview` on any port, and preview URLs. Set, a request
 * on an unlisted host gets the list back, so its ceremony fails verification instead of minting a passkey bound to
 * that host. The passkey's rpID stays the request hostname: a passkey made on one host never works on another.
 */
export const passkeyOrigins = (
  requestUrl: string,
  allowList: string | undefined,
): Array<string> => {
  const origin = new URL(requestUrl).origin;

  const allowed = (allowList ?? '')
    .split(',')
    .map((entry) => entry.trim().replace(/\/+$/, ''))
    .filter(Boolean);

  return allowed.length === 0 || allowed.includes(origin) ? [origin] : allowed;
};
