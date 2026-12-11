import * as v from 'valibot';
import { defineHandler } from 'void';
import type { JsonValue } from 'xrp-dev/x402';
import { renderPerOrigin } from '../src/lib/renderCache.ts';
import { openApiDocument } from './api/openapi.json.ts';

type Media = { example?: JsonValue; examples?: Record<string, { value: JsonValue }> };

type Parameter = {
  description?: string;
  example?: string;
  in: string;
  name: string;
  required: boolean;
};

type Operation = {
  description?: string;
  operationId: string;
  parameters?: ReadonlyArray<Parameter>;
  requestBody?: { content: Record<string, Media> };
  responses: Record<string, { content?: Record<string, Media>; description: string }>;
  summary: string;
  tags: ReadonlyArray<string>;
};

type MarkdownDocument = {
  externalDocs?: { description: string; url: string };
  info: { description: string; title: string };
  paths: Record<string, Record<string, Operation>>;
  servers: ReadonlyArray<{ url: string }>;
  tags: ReadonlyArray<{ description: string; name: string }>;
};

const block = (value: JsonValue) =>
  v.is(v.string(), value)
    ? ['```text', value, '```']
    : ['```json', JSON.stringify(value, null, 2), '```'];

const examplesOf = (media: Media | undefined): Array<[string, JsonValue]> =>
  media?.example === undefined
    ? Object.entries(media?.examples ?? {}).map(([name, { value }]) => [name, value])
    : [['', media.example]];

const parameterLine = ({ description, example, in: where, name, required }: Parameter) =>
  `- \`${name}\` (${where}, ${required ? 'required' : 'optional'})${description ? `: ${description}` : ''}${example === undefined ? '' : ` Example: \`${example}\``}`;

const section = (method: string, path: string, operation: Operation) => {
  const parameters = operation.parameters ?? [];

  const bodies = examplesOf(operation.requestBody?.content['application/json']).flatMap(
    ([name, value]) => ['', name ? `Request body, \`${name}\`:` : 'Request body:', ...block(value)],
  );

  const responses = Object.entries(operation.responses).flatMap(([status, response]) => {
    const [first] = Object.values(response.content ?? {}).flatMap((media) => examplesOf(media));

    return [
      '',
      `- \`${status}\`: ${response.description}`,
      ...(status.startsWith('2') && first ? ['', ...block(first[1])] : []),
    ];
  });

  return [
    '',
    `### ${method.toUpperCase()} ${path}`,
    '',
    operation.summary,
    ...(operation.description ? ['', operation.description] : []),
    ...(parameters.length > 0 ? ['', 'Parameters:', ...parameters.map(parameterLine)] : []),
    ...bodies,
    '',
    'Responses:',
    ...responses,
  ];
};

/** The spec as Markdown for an LLM: the same operations in the spec's order, grouped by tag. */
export const markdownOf = (document: MarkdownDocument) => {
  const origin = document.servers[0]?.url ?? '';

  const operations = Object.entries(document.paths).flatMap(([path, methods]) =>
    Object.entries(methods).map(([method, operation]) => ({ method, operation, path })),
  );

  const groups = document.tags.flatMap((tag) => {
    const own = operations.filter(({ operation }) => operation.tags.includes(tag.name));

    return own.length === 0
      ? []
      : [
          '',
          `## ${tag.name}`,
          '',
          tag.description,
          ...own.flatMap(({ method, operation, path }) => section(method, path, operation)),
        ];
  });

  return `${[
    `# ${document.info.title}`,
    '',
    `> ${document.info.description}`,
    '',
    `Server: ${origin}`,
    '',
    `- OpenAPI document: ${origin}/api/openapi.json`,
    `- Interactive reference: ${origin}/api/docs`,
    `- MCP server (JSON-RPC over POST): ${origin}/mcp`,
    ...(document.externalDocs
      ? [`- ${document.externalDocs.description}: ${document.externalDocs.url}`]
      : []),
    ...groups,
  ].join('\n')}\n`;
};

// ~65 KB: built once per origin instead of on every request (a Worker reuses its isolate).
const markdown = renderPerOrigin((origin) => markdownOf(openApiDocument(origin)));

export const GET = defineHandler((c) =>
  c.text(markdown(new URL(c.req.url).origin), 200, {
    'cache-control': 'public, max-age=300',
    'content-type': 'text/markdown; charset=utf-8',
  }),
);
