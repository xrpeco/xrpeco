import * as v from 'valibot';

export const XRPL_DOCS_MCP_URL = 'https://mcp.xrpledger.ai';
export const XRPL_DOCS_PROTOCOL_VERSION = '2025-11-25';
const MAX_SNIPPET_CHARS = 800;
const MAX_READ_CHARS = 2400;
const TIMEOUT_MS = 8000;

// The docs server answers 403 to a request with no User-Agent, which is what a Worker `fetch` sends by default.
const XRPL_DOCS_HEADERS = {
  accept: 'application/json, text/event-stream',
  'content-type': 'application/json',
  'MCP-Protocol-Version': XRPL_DOCS_PROTOCOL_VERSION,
  'User-Agent': 'xrp.eco',
} as const;

export const xrplDocHitSchema = v.object({
  content: v.string(),
  file: v.string(),
  score: v.number(),
  url: v.optional(v.string()),
});

export const xrplDocsResultSchema = v.object({
  results: v.array(xrplDocHitSchema),
  source: v.literal('mcp.xrpledger.ai'),
});

export const xrplDocReadResultSchema = v.object({
  content: v.string(),
  file: v.string(),
  source: v.literal('mcp.xrpledger.ai'),
  url: v.optional(v.string()),
});

export type XrplDocsResult = v.InferOutput<typeof xrplDocsResultSchema>;
export type XrplDocReadResult = v.InferOutput<typeof xrplDocReadResultSchema>;
type DocHit = v.InferOutput<typeof xrplDocHitSchema>;

const rpcResponseSchema = v.object({
  error: v.optional(v.object({ message: v.string() })),
  result: v.optional(
    v.object({
      content: v.array(v.object({ text: v.optional(v.string()), type: v.string() })),
      isError: v.optional(v.boolean()),
    }),
  ),
});

const searchPayloadSchema = v.object({
  results: v.array(v.object({ content: v.string(), file: v.string(), score: v.number() })),
});

const readPayloadSchema = v.object({
  content: v.optional(v.string()),
  sections: v.optional(v.array(v.object({ content: v.string(), title: v.string() }))),
});

// The docs server prefixes every path with the corpus it came from; each one maps back to the public page.
const DOC_PREFIXES: ReadonlyArray<readonly [string, string, boolean]> = [
  ['xrpl-org/docs/', 'https://xrpl.org/docs/', true],
  // A GitHub blob URL needs its file name, `README.md` included.
  ['xrpl-standards/', 'https://github.com/XRPLF/XRPL-Standards/blob/master/', false],
  ['opensource-ripple-com/docs/', 'https://opensource.ripple.com/docs/', true],
  ['docs-xrplevm-org/', 'https://docs.xrplevm.org/', true],
];

export const docUrlOf = (file: string): string | undefined => {
  for (const [prefix, base, stripExtension] of DOC_PREFIXES) {
    if (file.startsWith(prefix)) {
      const rest = file.slice(prefix.length);

      return `${base}${stripExtension ? rest.replace(/\.md$/i, '') : rest}`;
    }
  }

  return undefined;
};

type SearchArgs = {
  max_results: number;
  query: string;
};

type ReadArgs =
  | { path: string; section_titles: ReadonlyArray<string> }
  | { max_length: number; path: string; start_index: number };

const clip = (text: string) =>
  text.length > MAX_SNIPPET_CHARS ? `${text.slice(0, MAX_SNIPPET_CHARS)}…` : text;

/**
 * One JSON-RPC `tools/call` against the docs server, with the HTTP status, JSON-RPC error, `isError` answer and
 * missing text handled once so both tools share a single failure path.
 */
const callDocsTool = async ({
  args,
  fetchImpl,
  name,
}: {
  args: SearchArgs | ReadArgs;
  fetchImpl: typeof fetch;
  name: string;
}): Promise<string> => {
  const response = await fetchImpl(XRPL_DOCS_MCP_URL, {
    body: JSON.stringify({
      id: 1,
      jsonrpc: '2.0',
      method: 'tools/call',
      params: { arguments: args, name },
    }),
    headers: XRPL_DOCS_HEADERS,
    method: 'POST',
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });

  if (!response.ok) {
    throw new Error(`XRPL docs MCP answered HTTP ${response.status}.`);
  }

  const rpc = v.safeParse(rpcResponseSchema, await response.json());

  if (!rpc.success) {
    throw new Error('XRPL docs MCP returned an unexpected response.');
  }

  if (rpc.output.error) {
    throw new Error(rpc.output.error.message);
  }

  const text = rpc.output.result?.content.find(
    (entry) => entry.type === 'text' && typeof entry.text === 'string',
  )?.text;

  if (rpc.output.result?.isError || !text) {
    throw new Error(text ?? 'XRPL docs MCP returned no text content.');
  }

  return text;
};

const withUrl = <T extends { file: string }>(entry: T): T & { url?: string } => {
  const url = docUrlOf(entry.file);

  return url ? { ...entry, url } : entry;
};

const SOURCE = 'mcp.xrpledger.ai' as const;

export const searchXrplDocs = async ({
  fetchImpl = fetch,
  maxResults = 3,
  query,
}: {
  fetchImpl?: typeof fetch;
  maxResults?: number;
  query: string;
}): Promise<XrplDocsResult> => {
  const text = await callDocsTool({
    args: { max_results: maxResults, query },
    fetchImpl,
    name: 'XRPLDocsTarget___search_documentation',
  });

  let parsedJson: unknown;

  try {
    parsedJson = JSON.parse(text);
  } catch {
    throw new Error('XRPL docs MCP returned unreadable JSON.');
  }

  const payload = v.safeParse(searchPayloadSchema, parsedJson);

  if (!payload.success) {
    throw new Error('XRPL docs MCP returned an unexpected payload shape.');
  }

  return {
    results: payload.output.results
      .slice(0, maxResults)
      .map((hit): DocHit => withUrl({ ...hit, content: clip(hit.content) })),
    source: SOURCE,
  };
};

/** The server answers a JSON string; unwrap it so the model reads prose, not escaped JSON. */
const flattenReadText = (text: string): string => {
  let parsed: unknown;

  try {
    parsed = JSON.parse(text);
  } catch {
    return text;
  }

  const payload = v.safeParse(readPayloadSchema, parsed);

  if (!payload.success) {
    return text;
  }

  const sections = payload.output.sections ?? [];

  if (sections.length > 0) {
    return sections.map((section) => `## ${section.title}\n\n${section.content}`).join('\n\n');
  }

  return payload.output.content ?? text;
};

/** Reads specific sections (or the opening excerpt) of an XRPL doc page returned by `search_xrpl_docs`. */
export const readXrplDoc = async ({
  fetchImpl = fetch,
  file,
  sections,
}: {
  fetchImpl?: typeof fetch;
  file: string;
  sections?: ReadonlyArray<string>;
}): Promise<XrplDocReadResult> => {
  const titled = sections && sections.length > 0 ? sections : null;

  const text = await callDocsTool({
    args: titled
      ? { path: file, section_titles: titled }
      : { max_length: MAX_READ_CHARS, path: file, start_index: 0 },
    fetchImpl,
    name: titled ? 'XRPLDocsTarget___read_sections' : 'XRPLDocsTarget___read_documentation',
  });

  const flat = flattenReadText(text);

  return withUrl({
    content: clip(flat.length > MAX_READ_CHARS ? flat.slice(0, MAX_READ_CHARS) : flat),
    file,
    source: SOURCE,
  });
};
