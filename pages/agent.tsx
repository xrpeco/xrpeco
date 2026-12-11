import { useShared } from '@void/react';
import { fbs } from 'fbtee';
import { useQueryState } from 'nuqs';
import Chat from '../src/agent/Chat.tsx';
import type { SharedData } from '../src/lib/shared.ts';
import useDisasterMode from '../src/news/disasterMode.ts';
import Card from '../src/ui/Card.tsx';
import CopyText from '../src/ui/CopyText.tsx';
import Section from '../src/ui/Section.tsx';
import type { Props } from './agent.server.ts';

const safetyGuarantees = () => [
  fbs(
    'Holds no private keys or seeds (the AI and the MCP server never sign; they only prepare unsigned transactions)',
    'Agent safety list: no keys held',
  ),
  fbs(
    'Testnet by default, and your approval is required (the full address, amount, decoded memo and network are shown before signing)',
    'Agent safety list: human approval',
  ),
  fbs(
    'Payment limit (up to 100 XRP per payment; only open donation boxes registered on xrpeco as recipients)',
    'Agent safety list: payment cap',
  ),
  fbs(
    'Dangerous transactions are refused automatically (SetRegularKey, SignerListSet, AccountDelete and similar are stopped at the proposal stage)',
    'Agent safety list: dangerous transaction types',
  ),
  fbs(
    'Defences against prompt injection and misinformation (answers rest only on primary sources and ledger data)',
    'Agent safety list: prompt injection and misinformation',
  ),
];

const OpenFeed = () => (
  <Card title={<fbt desc="Agent: open feed card heading">Open transparency feed (free)</fbt>}>
    <p className="text-sm text-base-content/70">
      <fbt desc="Agent: open feed explanation">
        Built on goodwill: every donation box and its on-chain totals are free (CC0) for anyone, and
        any AI agent, to fetch.
      </fbt>
    </p>
    <a
      className="btn self-start btn-outline"
      href="/api/agent-feed"
      rel="noreferrer"
      target="_blank"
    >
      <fbt desc="Agent: open feed link, opens the JSON feed">Open the feed (/api/agent-feed)</fbt>
    </a>
  </Card>
);

export default function AgentPage({ box }: Props) {
  const { network, origin } = useShared<SharedData>();
  const { active: alert } = useDisasterMode();
  const [from] = useQueryState('from');

  return (
    <Section
      lead={
        <fbt desc="Agent: intro">
          The agent reads donation boxes, official alerts, shelters and the ledger, and can prepare
          a donation. It never holds your key: you check every payment and sign it with your own
          passkey.
        </fbt>
      }
      title={<fbt desc="Agent: page heading">Ask the agent</fbt>}
    >
      <details className="collapse-arrow collapse border border-base-300 bg-base-100">
        <summary className="collapse-title flex flex-wrap items-center gap-2 text-sm font-semibold">
          <span className="badge badge-soft badge-sm">XRPL AI Safety Guardrails</span>
          <span>
            <fbt desc="Agent: safety guardrails summary">
              Safe by design, following xrpl.org AI Tools and the Agent Wallet Skill (no private
              keys held, a human approves every payment)
            </fbt>
          </span>
        </summary>
        <div className="collapse-content text-xs text-base-content/80">
          <ul className="space-y-1 pl-1">
            {safetyGuarantees().map((item) => (
              <li className="flex items-start gap-2" key={item}>
                <span aria-hidden className="text-base-content/50">
                  •
                </span>
                <span>{item}</span>
              </li>
            ))}
          </ul>
          <p className="mt-2 text-xs text-base-content/70">
            <fbt desc="Agent: safety panel note on the MCP endpoint and its docs">
              MCP endpoint: POST <fbt:param name="endpoint">{'/mcp'}</fbt:param> (read-only
              JSON-RPC; it only prepares unsigned transactions). Docs:{' '}
              <fbt:param name="docs">{'/llms.txt'}</fbt:param>
            </fbt>
          </p>
        </div>
      </details>
      <div className="grid gap-6 lg:grid-cols-[2fr_1fr]">
        <div className="flex min-w-0 flex-col gap-4">
          {box ? (
            <div className="alert alert-soft text-sm" role="status">
              <span className="min-w-0 break-words">
                <fbt desc="Agent: the box the visitor came from">
                  Asking about <fbt:param name="title">{box.title}</fbt:param>
                </fbt>
              </span>
            </div>
          ) : alert ? (
            <div className="alert alert-soft text-sm alert-warning" role="status">
              <fbt desc="Agent: disaster mode notice">
                An alert is active. The agent puts safety first.
              </fbt>
            </div>
          ) : null}
          <Chat box={box} from={from} />
        </div>
        <div className="flex min-w-0 flex-col gap-6 lg:self-start">
          <OpenFeed />
          <Card title={<fbt desc="Agent: MCP card heading">For other agents (MCP)</fbt>}>
            <p className="text-sm text-base-content/70">
              <fbt desc="Agent: MCP explanation">
                The same read-only tools, plus XRPL account, transaction and decode tools, over MCP
                (Streamable HTTP, JSON). Includes batch_query, describe_api, and run_code
                (QuickJS-WASM Code Mode). No tool signs.
              </fbt>
            </p>
            <p className="text-sm text-base-content/70">
              <fbt desc="Agent: the XRPL network the MCP tools read">
                The tools read <fbt:param name="network">{network}</fbt:param>.
              </fbt>
            </p>
            <CopyText
              label={fbs('MCP server URL', 'Agent: copy field label for the MCP endpoint')}
              text={`${origin}/mcp`}
            />
            <details className="collapse-arrow collapse border border-base-300 bg-base-200/40 text-xs">
              <summary className="collapse-title min-h-0 py-2 font-medium">
                <fbt desc="Agent: MCP client config snippet toggle">Client config (JSON)</fbt>
              </summary>
              <div className="collapse-content flex flex-col gap-2 pt-0">
                <CopyText
                  label={fbs('MCP client JSON', 'Agent: copy field label for MCP client JSON')}
                  text={JSON.stringify(
                    { mcpServers: { xrpeco: { type: 'http', url: `${origin}/mcp` } } },
                    null,
                    2,
                  )}
                />
                <CopyText
                  label={fbs(
                    'Claude Code command',
                    'Agent: copy field label for the command that adds the MCP server to Claude Code',
                  )}
                  text={`claude mcp add --transport http xrpeco ${origin}/mcp`}
                />
              </div>
            </details>
            <div className="flex flex-wrap gap-3 text-xs">
              <a className="link link-hover" href="/llms.txt" rel="noreferrer" target="_blank">
                /llms.txt
              </a>
              <a className="link link-hover" href="/api/docs" rel="noreferrer" target="_blank">
                /api/docs
              </a>
            </div>
          </Card>
        </div>
      </div>
    </Section>
  );
}
