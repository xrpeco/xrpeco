import type { ReactNode } from 'react';

// Only known internal xrpeco routes become clickable links; external URLs and unknown paths stay plain text.
const APP_PATH =
  /^\/(?:(?:agent|anpi|board|call|contacts|directory|disaster|give|hanko|join|llms\.txt|map|new|news|pay|proxy|receive|relief|status|vouchers|wallet)|(?:api\/(?:agent-feed|docs|openapi\.json))|(?:c\/[a-z0-9-]+)|(?:tx\/[0-9A-Fa-f]{64})|(?:anpi\/r[1-9A-HJ-NP-Za-km-z]{24,34}))$/;

// Matches **bold**, `inline code`, or an internal /path token not preceded by a URL/word character.
const TOKEN =
  /\*\*([^*\n]+)\*\*|`([^`\n]+)`|(?<![A-Za-z0-9_:/.-])(\/(?:api\/[a-z-]+(?:\.json)?|c\/[a-z0-9-]+|tx\/[0-9A-Fa-f]{64}|anpi\/r[1-9A-HJ-NP-Za-km-z]{24,34}|[a-z]+(?:\.txt)?))(?![A-Za-z0-9_/-])/g;

/**
 * Pure React inline formatter for streamed assistant answers (no HTML parsing or dangerouslySetInnerHTML).
 * Renders **bold**, `code`, and verified internal app paths like /relief or /c/amakusa-meals as clickable links.
 */
export const formatReply = (text: string): Array<ReactNode> => {
  const nodes: Array<ReactNode> = [];
  let cursor = 0;
  let key = 0;

  for (const match of text.matchAll(TOKEN)) {
    const start = match.index;

    if (start > cursor) {
      nodes.push(text.slice(cursor, start));
    }

    const [raw, bold, code, route] = match;

    if (bold !== undefined) {
      nodes.push(
        <strong className="font-semibold" key={key++}>
          {bold}
        </strong>,
      );
    } else if (code !== undefined) {
      nodes.push(
        <code className="rounded bg-base-300/60 px-1 py-0.5 font-mono text-[0.9em]" key={key++}>
          {code}
        </code>,
      );
    } else if (route !== undefined && APP_PATH.test(route)) {
      nodes.push(
        <a className="link font-medium link-primary" href={route} key={key++}>
          {route}
        </a>,
      );
    } else {
      nodes.push(raw);
    }

    cursor = start + raw.length;
  }

  if (cursor < text.length) {
    nodes.push(text.slice(cursor));
  }

  return nodes;
};
