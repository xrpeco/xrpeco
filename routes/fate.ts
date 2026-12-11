import { defineHandler } from 'void';
import { fateStream } from '../src/fate/live.ts';
import { clampPageSizes } from '../src/fate/pageArgs.ts';
import { fateLive, fateServer } from '../src/fate/server.ts';

const clamped = (text: string) => {
  try {
    return clampPageSizes(text);
  } catch {
    // Not JSON: passed on unchanged, so fate answers its own 400.
    return text;
  }
};

// The fate client only POSTs. void-fate's GET would run the same batch executor without the page-size clamp below or
// the body cap and rate limit, which middleware/03.limits.ts attaches to POST /fate.
export const GET = defineHandler((c) => c.text('Method Not Allowed', 405, { allow: 'POST' }));

// void-fate's POST handler, with page sizes capped first.
export const POST = defineHandler(async (c) => {
  const raw = c.req.raw;
  const body = clamped(await raw.text());

  if (body === null) {
    return c.json({ error: 'too many operations' }, 413);
  }

  const request = new Request(raw.url, { body, headers: raw.headers, method: 'POST' });

  return fateLive.withContext({ env: c.env, stream: fateStream }, () =>
    fateServer.handleRequest(request, c),
  );
});
