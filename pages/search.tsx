import { Link } from '@void/react';
import { fbs } from 'fbtee';
import { BadgeCheck, ExternalLink, Search } from 'lucide-react';
import { parseAsString, useQueryState } from 'nuqs';
import { useEffect, useState } from 'react';
import { FetchError, fetch as fetchRoute } from 'void/client';
import { categoryLabel } from '../src/directory/categoryLabel.ts';
import { PREFECTURES } from '../src/lib/prefectures.ts';
import { QUERY_MAX, type SearchResult } from '../src/search/search.ts';
import { KindBadge } from '../src/ui/CampaignCard.tsx';
import Card from '../src/ui/Card.tsx';
import { NO_ZOOM } from '../src/ui/Input.tsx';
import Section from '../src/ui/Section.tsx';
import { explorerAccount, useNetwork } from '../src/xrpl/network.ts';
import useLedger from '../src/xrpl/useLedger.ts';

const TYPING_MS = 300;

// No retry: a second try right after a 429 would only spend the next search's allowance.
const readResults = async (query: string) => {
  try {
    return (await fetchRoute('/api/search', { query: { q: query }, retry: 0 })).results;
  } catch (error) {
    throw new Error(
      error instanceof FetchError && error.status === 429
        ? fbs('Too many searches. Wait a minute and try again.', 'Search: rate limited')
        : fbs('Search failed. Try again.', 'Search: request failed'),
      { cause: error },
    );
  }
};

const TypeBadge = ({ children }: { children: string }) => (
  <span className="badge badge-outline badge-sm">{children}</span>
);

const ResultRow = ({ result }: { result: SearchResult }) => {
  const network = useNetwork();

  switch (result.kind) {
    case 'area': {
      return (
        <li className="list-row items-center">
          <TypeBadge>{fbs('Area', 'Search: result type badge')}</TypeBadge>
          <Link className="link font-medium link-hover" href={`/area/${result.prefecture}`}>
            {result.prefecture}
          </Link>
        </li>
      );
    }

    case 'box': {
      return (
        <li className="list-row items-center">
          <TypeBadge>{fbs('Donation box', 'Search: result type badge')}</TypeBadge>
          <div className="flex min-w-0 flex-col gap-1">
            <Link className="link font-medium link-hover" href={`/c/${result.id}`}>
              {result.title}
            </Link>
            <span className="flex flex-wrap items-center gap-2 text-xs text-base-content/70">
              <KindBadge kind={result.boxKind} />
              {[result.prefecture, result.place].filter(Boolean).join(' ')}
            </span>
          </div>
        </li>
      );
    }

    case 'account': {
      return (
        <li className="list-row items-center">
          <span className="badge gap-1 badge-soft badge-sm whitespace-nowrap badge-success">
            <BadgeCheck aria-hidden className="size-3" />
            <fbt desc="Search: result type badge for an account the ledger vouches for">
              Verified
            </fbt>
          </span>
          <div className="flex min-w-0 flex-col gap-1">
            <a
              className="link font-mono text-sm break-all link-hover"
              href={explorerAccount(network, result.address)}
              rel="noreferrer"
              target="_blank"
            >
              {result.address}
            </a>
            {result.domain ? (
              <span className="text-xs text-base-content/70">
                <fbt desc="Search: the account's own website names it back">
                  Website <fbt:param name="domain">{result.domain}</fbt:param> names this account
                </fbt>
              </span>
            ) : null}
            {result.vouchedBy.map((box) => (
              <span className="text-xs text-base-content/70" key={box.id}>
                <fbt desc="Search: a donation box issued this account a shop credential">
                  Shop vouched by{' '}
                  <fbt:param name="box">
                    <Link className="link" href={`/c/${box.id}`}>
                      {box.title}
                    </Link>
                  </fbt:param>
                </fbt>
              </span>
            ))}
          </div>
        </li>
      );
    }

    case 'listed': {
      return (
        <li className="list-row items-center">
          <TypeBadge>{categoryLabel(result.category)}</TypeBadge>
          <div className="flex min-w-0 flex-col gap-1">
            <a
              className="inline-flex link items-center gap-1 font-medium link-hover"
              href={result.source}
              rel="noreferrer"
              target="_blank"
            >
              {result.name}
              <ExternalLink aria-hidden className="size-3" />
            </a>
            {result.address ? (
              <>
                <span className="font-mono text-xs break-all text-base-content/70">
                  {result.address}
                </span>
                {result.tag === undefined ? null : (
                  <span className="text-xs font-semibold">
                    <fbt desc="Search: the destination tag a listed account requires">
                      Destination tag (required): <fbt:param name="tag">{result.tag}</fbt:param>
                    </fbt>
                  </span>
                )}
                <Link className="link text-xs" href="/give">
                  <fbt desc="Search: link to give to a listed account directly">Give directly</fbt>
                </Link>
              </>
            ) : null}
          </div>
        </li>
      );
    }
  }
};

const resultKey = (result: SearchResult) =>
  result.kind === 'area'
    ? result.prefecture
    : result.kind === 'box'
      ? result.id
      : result.kind === 'account'
        ? result.address
        : result.source;

const Results = ({ query }: { query: string }) => {
  const results = useLedger(() => readResults(query), query);

  if (results.status === 'loading') {
    return (
      <div aria-busy className="flex flex-col gap-2" role="status">
        <span className="sr-only">{fbs('Searching', 'Search: loading label')}</span>
        <div aria-hidden className="h-6 w-full skeleton" />
        <div aria-hidden className="h-6 w-full skeleton" />
      </div>
    );
  }

  if (results.status === 'error') {
    return (
      <div className="alert alert-soft alert-error" role="alert">
        <span>{results.error}</span>
        <button className="btn sm:btn-sm" onClick={results.reload} type="button">
          <fbt desc="Search: retry button">Retry</fbt>
        </button>
      </div>
    );
  }

  return results.data.length === 0 ? (
    <div className="alert alert-soft alert-info">
      <fbt desc="Search: nothing found">
        Nothing found. Only donation boxes, areas, verified shops and listed places appear here;
        people are never searchable.
      </fbt>
    </div>
  ) : (
    <ul aria-label={fbs('Search results', 'Search: results list label')} className="list -mx-4">
      {results.data.map((result) => (
        <ResultRow key={`${result.kind}:${resultKey(result)}`} result={result} />
      ))}
    </ul>
  );
};

export default function SearchPage() {
  const [saved, setSaved] = useQueryState('q', parseAsString.withDefault(''));
  const [text, setText] = useState(saved);
  const query = saved.trim();

  // The URL (and the request) follows the box once typing pauses, so each keystroke is not a search.
  useEffect(() => {
    const timer = setTimeout(() => void setSaved(text.trim() || null), TYPING_MS);

    return () => clearTimeout(timer);
  }, [text, setSaved]);

  return (
    <Section
      lead={
        <fbt desc="Search: page lead">
          Find a donation box, an area, or a shop by name, place or r-address. People who give, post
          or report their safety are not listed.
        </fbt>
      }
      title={<fbt desc="Search: page heading">Search</fbt>}
    >
      <form
        onSubmit={(event) => {
          event.preventDefault();
          void setSaved(text.trim() || null);
        }}
        role="search"
      >
        <label className="input w-full max-w-xl">
          <Search aria-hidden className="size-4 opacity-60" />
          <input
            aria-label={fbs('Search', 'Search: input label')}
            className={NO_ZOOM}
            enterKeyHint="search"
            maxLength={QUERY_MAX}
            onChange={(event) => setText(event.target.value)}
            placeholder={fbs('Name, prefecture or r-address', 'Search: input placeholder')}
            type="search"
            value={text}
          />
        </label>
      </form>
      {query ? (
        <Results query={query} />
      ) : (
        <Card title={<fbt desc="Search: list of all prefectures heading">Areas</fbt>}>
          <ul className="grid grid-cols-4 gap-1 sm:grid-cols-6 lg:grid-cols-8">
            {PREFECTURES.map((name) => (
              <li key={name}>
                <Link className="btn w-full btn-ghost px-1 sm:btn-sm" href={`/area/${name}`}>
                  {name}
                </Link>
              </li>
            ))}
          </ul>
        </Card>
      )}
    </Section>
  );
}
