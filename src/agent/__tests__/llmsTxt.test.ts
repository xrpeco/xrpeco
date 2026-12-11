import { type Handler, Hono } from 'hono';
import * as v from 'valibot';
import { expect, test } from 'vite-plus/test';
import { GET as getApiDocs, SCALAR_BUNDLE_URL } from '../../../routes/api/docs.ts';
import { openApiDocument } from '../../../routes/api/openapi.json.ts';
import { markdownOf } from '../../../routes/llms.txt.ts';
import { partialFake } from '../../test/fakes.ts';
const document = openApiDocument('https://xrp.eco');

const operations = Object.entries(document.paths).flatMap(([path, methods]) =>
  Object.entries(methods).map(([method, operation]) => ({ method, operation, path })),
);

const node = v.record(v.string(), v.unknown());

test('every operation is listed once, under its own heading, with a unique operationId', () => {
  const markdown = markdownOf(document);
  const ids = operations.map(({ operation }) => operation.operationId);

  expect(new Set(ids).size).toBe(ids.length);

  for (const { method, path } of operations) {
    const heading = `### ${method.toUpperCase()} ${path}`;

    expect(
      markdown.split('\n').filter((line) => line === heading),
      heading,
    ).toHaveLength(1);
  }
});

test('the Markdown has no leaked placeholders', () => {
  const markdown = markdownOf(document);

  expect(markdown).not.toContain('undefined');
  expect(markdown).not.toContain('[object Object]');
  expect(markdown).toContain('https://xrp.eco/api/openapi.json');
});

test('every $ref in the document resolves', () => {
  const refs = [...JSON.stringify(document).matchAll(/"\$ref":"#\/([^"]*)"/g)].map(
    (match) => match[1] ?? '',
  );

  for (const ref of refs) {
    const found = ref
      .split('/')
      .reduce<unknown>((current, key) => v.parse(node, current)[key], document);

    expect(found, ref).toBeDefined();
  }
});

test('llms.txt lists every MCP tool with an example call, and shows find_campaigns then get_campaign', () => {
  const markdown = markdownOf(document);

  expect(markdown).toContain('- find_campaigns {"prefecture":"熊本県"}: Find donation boxes');
  expect(markdown).toContain('- simulate_tx {"tx":{');
  expect(markdown).toContain('- tx {"transaction":"<64 hex digits>"}: XRPL transaction');
  expect(markdown).toContain('"name": "get_campaign"');
});

test('the docs page loads a pinned Scalar bundle, not whatever the CDN serves today', async () => {
  const app = new Hono().get('/api/docs', partialFake<typeof getApiDocs, Handler>(getApiDocs));
  const html = await (await app.request('/api/docs')).text();

  expect(html).toContain(SCALAR_BUNDLE_URL);
});

test('the OpenAPI route answers the cached JSON with its content type and caching header', async () => {
  const { GET } = await import('../../../routes/api/openapi.json.ts');
  const app = new Hono().get('/api/openapi.json', partialFake<typeof GET, Handler>(GET));

  const first = await app.request('https://xrp.eco/api/openapi.json');
  const second = await app.request('https://xrp.eco/api/openapi.json');

  expect(first.status).toBe(200);
  expect(first.headers.get('content-type')).toBe('application/json');
  expect(first.headers.get('cache-control')).toBe('public, max-age=300');
  const body = await second.json();

  expect(await first.text()).toBe(JSON.stringify(body));
  expect(v.parse(node, body)).toMatchObject({ openapi: '3.1.0' });
});
