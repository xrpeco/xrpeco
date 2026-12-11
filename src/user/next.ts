import type { RouteUrl } from 'void/routes';

// Where to go after signing in. Only a same-site path counts: "//host" and "/\host" are other sites to a browser,
// and URL parsers drop or rewrite spaces and control characters.
export const SAME_SITE_PATH = /^\/(?![/\\])[^\\\s\p{Cc}]*$/u;

export const safeNext = (next: string | null | undefined): RouteUrl =>
  // SAFETY: a same-site path checked above; an unknown one shows the not-found page, like any typed URL.
  next && SAME_SITE_PATH.test(next) ? (next as RouteUrl) : '/';
