import { defineMiddleware } from 'void';

// The client build's module graph (/.vite/manifest.json) has to stay an uploaded asset: Void's SSR reads it through the
// ASSETS binding for each page's stylesheet links (leaving it out of the upload served every page without CSS). That
// read never passes through here, so visitors get a 404 while the pages keep their CSS.
export default defineMiddleware(async (context, next) =>
  context.req.path.startsWith('/.vite/') ? context.json({ error: 'not_found' }, 404) : next(),
);
