import { describe, expect, it } from 'vite-plus/test';
import {
  docUrlOf,
  readXrplDoc,
  searchXrplDocs,
  XRPL_DOCS_MCP_URL,
  XRPL_DOCS_PROTOCOL_VERSION,
} from '../xrplDocs.ts';

describe('xrplDocs MCP client', () => {
  it('maps xrpl-org/docs and XRPL-Standards paths to canonical URLs', () => {
    expect(docUrlOf('xrpl-org/docs/references/protocol/transactions/types/escrowcancel.md')).toBe(
      'https://xrpl.org/docs/references/protocol/transactions/types/escrowcancel',
    );
    expect(docUrlOf('xrpl-standards/XLS-0085-token-escrow/README.md')).toBe(
      'https://github.com/XRPLF/XRPL-Standards/blob/master/XLS-0085-token-escrow/README.md',
    );
    expect(docUrlOf('docs-xrplevm-org/pages/bridge/general-message-passing.md')).toBe(
      'https://docs.xrplevm.org/pages/bridge/general-message-passing',
    );
    expect(docUrlOf('other-repo/readme.md')).toBeUndefined();
  });

  it('calls mcp.xrpledger.ai with MCP-Protocol-Version and clips long snippets', async () => {
    const calls: Array<{ init?: RequestInit; url: string }> = [];
    const longContent = 'a'.repeat(900);

    const mockFetch: typeof fetch = async (input, init) => {
      calls.push({ init, url: String(input) });

      return new Response(
        JSON.stringify({
          id: 1,
          jsonrpc: '2.0',
          result: {
            content: [
              {
                text: JSON.stringify({
                  results: [
                    {
                      content: longContent,
                      file: 'xrpl-org/docs/concepts/payment-types/escrow.md',
                      score: 0.91,
                    },
                  ],
                }),
                type: 'text',
              },
            ],
            isError: false,
          },
        }),
        { headers: { 'content-type': 'application/json' }, status: 200 },
      );
    };

    const result = await searchXrplDocs({
      fetchImpl: mockFetch,
      maxResults: 2,
      query: 'EscrowCancel',
    });

    expect(calls).toHaveLength(1);
    expect(calls[0]?.url).toBe(XRPL_DOCS_MCP_URL);
    expect(new Headers(calls[0]?.init?.headers).get('MCP-Protocol-Version')).toBe(
      XRPL_DOCS_PROTOCOL_VERSION,
    );
    // The server answers 403 without a User-Agent, which is what a Worker fetch would otherwise send.
    expect(new Headers(calls[0]?.init?.headers).get('User-Agent')).toBe('xrp.eco');
    expect(result.source).toBe('mcp.xrpledger.ai');
    expect(result.results).toHaveLength(1);
    expect(result.results[0]?.url).toBe('https://xrpl.org/docs/concepts/payment-types/escrow');
    expect(result.results[0]?.content.length).toBe(801);
    expect(result.results[0]?.content.endsWith('…')).toBe(true);
  });

  it('throws on non-200 HTTP status', async () => {
    await expect(
      searchXrplDocs({
        fetchImpl: async () => new Response('Not Found', { status: 404 }),
        maxResults: 2,
        query: 'EscrowCancel',
      }),
    ).rejects.toThrow('HTTP 404');
  });

  it('reads specific sections via XRPLDocsTarget___read_sections and clips output', async () => {
    const seen: Array<string> = [];
    const res = await readXrplDoc({
      fetchImpl: async (_url, init) => {
        seen.push(String(init?.body ?? ''));

        return new Response(
          JSON.stringify({
            id: 1,
            jsonrpc: '2.0',
            result: { content: [{ text: '# Overview\nTokenEscrow', type: 'text' }] },
          }),
          { headers: { 'content-type': 'application/json' }, status: 200 },
        );
      },
      file: 'xrpl-standards/XLS-0085-token-escrow/README.md',
      sections: ['Overview'],
    });

    expect(seen[0]).toContain('XRPLDocsTarget___read_sections');
    expect(seen[0]).toContain('"section_titles"');
    expect(seen[0]).not.toContain('file_path');
    expect(res.url).toBe(
      'https://github.com/XRPLF/XRPL-Standards/blob/master/XLS-0085-token-escrow/README.md',
    );
    expect(res.content).toContain('TokenEscrow');
  });
});
