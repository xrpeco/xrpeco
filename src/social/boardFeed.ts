import { fbs } from 'fbtee';
import type { TrustLevel } from './moderation.ts';
import type { PostView } from './post.ts';

export type TrustFilter = 'all' | 'safe' | 'alert';

export const isAlertLevel = (level: TrustLevel) => level === 'caution' || level === 'flagged';

export const countAlerts = (levels: ReadonlyArray<TrustLevel>) =>
  levels.filter(isAlertLevel).length;

const matchesTrustFilter = (level: TrustLevel, filter: TrustFilter) => {
  if (filter === 'safe') {
    return level === 'unverified';
  }

  if (filter === 'alert') {
    return isAlertLevel(level);
  }

  return true;
};

type SearchablePost = Pick<PostView, 'body' | 'prefecture' | 'address'>;

const matchesSearch = (post: SearchablePost, normalizedQuery: string) => {
  if (!normalizedQuery) {
    return true;
  }

  const hay = `${post.body} ${post.prefecture ?? ''} ${post.address}`.toLowerCase();

  return hay.includes(normalizedQuery);
};

export const filterBoardPosts = <T extends SearchablePost>(
  posts: ReadonlyArray<T>,
  levelOf: (post: T) => TrustLevel,
  filter: TrustFilter,
  query: string,
): Array<T> => {
  const normalizedQuery = query.trim().toLowerCase();

  return posts.filter(
    (post) => matchesTrustFilter(levelOf(post), filter) && matchesSearch(post, normalizedQuery),
  );
};

export const freshPosts = <T extends { id: string }>(
  shown: ReadonlyArray<T>,
  page: ReadonlyArray<T>,
): Array<T> => {
  const seen = new Set(shown.map((post) => post.id));

  return page.filter((post) => !seen.has(post.id));
};

// The server cannot say how many older posts exist, so a full page is the only sign of more.
export const hasMoreOlder = (freshCount: number, fetchedCount: number, pageLimit: number) =>
  freshCount > 0 && fetchedCount >= pageLimit;

// One button: reveal what is already loaded, and only when that runs out ask the server for older posts.
export const moreAction = (
  matching: number,
  visible: number,
  olderFull: boolean,
): 'show' | 'older' | null => {
  if (matching > visible) {
    return 'show';
  }

  return olderFull ? 'older' : null;
};

// matchesSearch reads exactly these three fields; keep the wording in step with it.
export const boardSearchPlaceholder = () =>
  fbs('Search post text, prefecture or r-address…', 'Board: search placeholder');

// Templates add a line to whatever the user already typed, and the body is capped at the
// server's limit rather than rejected later.
export const appendTemplateText = (current: string, text: string, max: number) =>
  (current.trim() ? `${current.trimEnd()}\n${text}` : text).slice(0, max);
