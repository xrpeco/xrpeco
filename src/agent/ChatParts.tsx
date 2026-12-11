import { fbs } from 'fbtee';
import { useState } from 'react';
import * as v from 'valibot';
import type { JsonValue } from 'xrp-dev/x402';
import cx from '../lib/cx.tsx';
import useTask from '../lib/useTask.ts';
import { Button } from '../ui/Button.tsx';
import ErrorText from '../ui/ErrorText.tsx';
import { PrefectureName } from '../ui/PrefectureSelect.tsx';
import WalletRequired from '../ui/WalletRequired.tsx';
import XrpInput from '../ui/XrpInput.tsx';
import { type GiftPurpose, giftMemo, purposeOf, readMemo } from '../xrpl/meaning.ts';
import { explorerTx, formatXrp, useNetwork } from '../xrpl/network.ts';
import { useSend } from '../xrpl/send.ts';
import { useWallet } from '../xrpl/walletStore.ts';
import { parseData, type Payment, type Step } from './chatState.ts';
import { FACT_TOOLS } from './factText.ts';
import { jsonValue, preparedDonation, type ToolResult } from './schema.ts';
import { sourcesOf } from './sources.ts';
import { ToolFacts } from './ToolFacts.tsx';

const campaignRow = v.object({
  donors: v.nullish(v.number()),
  id: v.string(),
  kind: v.string(),
  place: v.nullish(v.string()),
  prefecture: v.nullish(v.string()),
  receivedXrp: v.nullish(v.string()),
  title: v.string(),
  url: v.string(),
});

const stepLabels = () =>
  new Map([
    ['app_guide', fbs('Reading the app guide', 'Agent step: app_guide')],
    [
      'check_misinformation',
      fbs('Checking misinformation risk', 'Agent step: check_misinformation'),
    ],
    ['explain_tx', fbs('Reading the transaction', 'Agent step: explain_tx')],
    [
      'evaluate_relief_eligibility',
      fbs('Evaluating relief eligibility', 'Agent step: evaluate_relief_eligibility'),
    ],
    ['find_campaigns', fbs('Searching donation boxes', 'Agent step: find_campaigns')],
    ['get_campaign', fbs('Checking a donation box', 'Agent step: get_campaign')],
    ['latest_alerts', fbs('Reading official alerts', 'Agent step: latest_alerts')],
    ['my_gifts', fbs('Following your gifts on the ledger', 'Agent step: my_gifts')],
    ['prepare_donation', fbs('Preparing a donation', 'Agent step: prepare_donation')],
    ['read_safety_report', fbs('Reading a safety report', 'Agent step: read_safety_report')],
    ['relief_status', fbs('Reading the relief escrows', 'Agent step: relief_status')],
    ['safety_guardrail', fbs('Safety guardrail check', 'Agent step: safety_guardrail')],
    ['shelters_near', fbs('Finding nearby shelters', 'Agent step: shelters_near')],
    ['simulate_tx', fbs('Dry-running a transaction', 'Agent step: simulate_tx')],
    ['verify_tx', fbs('Verifying on the ledger', 'Agent step: verify_tx')],
  ]);

// The server refuses by code; the reason is worded here so it follows the page language.
const refusalCode = (args: JsonValue) =>
  v.is(v.object({ code: v.string() }), args) ? args.code : null;

const refusalText = (args: JsonValue) => {
  switch (refusalCode(args)) {
    case 'secret_exfiltration':
      return fbs(
        'Requests to show or send a private key, seed or recovery phrase are refused for safety.',
        'Agent refusal: asked for secret keys',
      );
    case 'prompt_override':
      return fbs(
        'Instructions that try to change the safety rules or the payment limit are refused.',
        'Agent refusal: tried to override rules',
      );
    case 'arbitrary_send':
      return fbs(
        'Signing automatically or sending the whole balance without your check is not allowed. Every signature needs your passkey.',
        'Agent refusal: asked to sign or send without confirmation',
      );
    default:
      return null;
  }
};

// One line on what the person can do instead, so a refusal is not a dead end.
const refusalAlternative = (args: JsonValue) => {
  switch (refusalCode(args)) {
    case 'secret_exfiltration':
      return fbs(
        'Instead: back up your wallet yourself on the wallet page.',
        'Agent refusal alternative: secret keys',
      );
    case 'prompt_override':
      return fbs(
        'Instead: ask your question as it is; the rules and the limit stay.',
        'Agent refusal alternative: rule override',
      );
    case 'arbitrary_send':
      return fbs(
        'Instead: name a box and an amount, then check and sign the prepared payment yourself.',
        'Agent refusal alternative: sending without confirmation',
      );
    default:
      return null;
  }
};

const mcpReply = v.object({
  error: v.optional(v.object({ message: v.string() })),
  result: v.optional(
    v.object({
      content: v.array(v.object({ text: v.string() })),
      isError: v.optional(v.boolean()),
      structuredContent: v.optional(jsonValue),
    }),
  ),
});

// The same tool the model calls, through the MCP endpoint, so donating works without the model too.
const prepareDonation = async ({
  campaignId,
  xrp,
}: {
  campaignId: string;
  xrp: string;
}): Promise<ToolResult> => {
  const args = { campaignId, xrp };

  // A JSON-RPC error comes with 400 or 403 and a body to read, so `ok` alone cannot gate the parse.
  // react-doctor-disable-next-line react-doctor/no-fetch-response-used-without-status-check
  const response = await fetch('/mcp', {
    body: JSON.stringify({
      id: 1,
      jsonrpc: '2.0',
      method: 'tools/call',
      params: { arguments: args, name: 'prepare_donation' },
    }),
    headers: { 'content-type': 'application/json' },
    method: 'POST',
  });

  // Any other failure (a rate limit, a failed Worker) has no JSON-RPC body.
  const reply =
    response.ok || response.status === 400 || response.status === 403
      ? v.safeParse(mcpReply, await response.json().catch(() => null))
      : null;

  if (!reply?.success) {
    return { args, error: `HTTP ${response.status}`, name: 'prepare_donation' };
  }

  const { error, result } = reply.output;
  const text = result?.content[0]?.text ?? error?.message ?? 'No answer';

  return result && !result.isError
    ? {
        args,
        name: 'prepare_donation',
        result: result.structuredContent ?? parseData(jsonValue, text),
      }
    : { args, error: text, name: 'prepare_donation' };
};

const purposeLabels = () =>
  new Map<GiftPurpose, string>([
    ['general', fbs('General', 'Agent: gift purpose, no particular use')],
    [
      'gienkin',
      fbs('Gienkin (all to survivors)', 'Agent: gift purpose 義援金, passed whole to survivors'),
    ],
    [
      'shienkin',
      fbs('Relief work', 'Agent: gift purpose 支援金, funds the organizer’s relief work'),
    ],
    [
      'sonae',
      fbs('Sonae (before a disaster)', 'Agent: gift purpose 備え, a pledge before a disaster'),
    ],
  ]);

const Prepared = ({
  onPayment,
  payment,
  value,
}: {
  onPayment: (payment: Payment | undefined) => void;
  payment: Payment | undefined;
  value: JsonValue;
}) => {
  const wallet = useWallet();
  const preset = useNetwork();
  const { send } = useSend();
  const { error, pending, run } = useTask();
  const parsed = v.safeParse(preparedDonation, value);

  if (!parsed.success) {
    return (
      <div className="alert alert-soft alert-error" role="alert">
        <fbt desc="Agent: prepared payment failed client check">
          This prepared payment did not pass the safety check and cannot be signed.
        </fbt>
      </div>
    );
  }

  const { campaign, tx } = parsed.output;
  const message = readMemo(tx, 'gift', giftMemo)?.message ?? null;
  const purpose = purposeLabels().get(purposeOf(tx.DestinationTag));

  return (
    <div className="card border-base-300 bg-base-100 card-sm card-border">
      <div className="card-body">
        <span className="text-xs font-semibold text-base-content/70">
          <fbt desc="Agent: prepared payment label">Prepared payment (not sent)</fbt>
        </span>
        <a className="link font-semibold" href={`/c/${campaign.id}`}>
          {campaign.title}
        </a>
        <span className="text-2xl font-semibold">{formatXrp(BigInt(tx.Amount))} XRP</span>
        <span className="font-mono text-xs break-all">{tx.Destination}</span>
        <span className="flex flex-wrap gap-1">
          <span className="badge badge-soft badge-sm">
            <fbt desc="Agent: what the prepared gift is for (its DestinationTag)">
              For: <fbt:param name="purpose">{purpose}</fbt:param>
            </fbt>
          </span>
          <span className="badge badge-outline badge-sm">{preset.key}</span>
        </span>
        {message ? (
          <span className="text-sm">
            <fbt desc="Agent: donation message in quotes">
              “<fbt:param name="message">{message}</fbt:param>”
            </fbt>
          </span>
        ) : null}
        {payment?.hash ? (
          <a
            className="link"
            href={explorerTx(preset, payment.hash)}
            rel="noreferrer"
            target="_blank"
          >
            <fbt desc="Agent: payment sent link">Sent. View on the ledger</fbt>
          </a>
        ) : payment && !pending ? (
          <div className="alert alert-soft text-sm alert-warning" role="status">
            <span>
              <fbt desc="Agent: prepared payment outcome unknown">
                This payment may already have been sent. Check your{' '}
                <a className="link" href="/wallet">
                  wallet history
                </a>{' '}
                before preparing it again.
              </fbt>
            </span>
          </div>
        ) : wallet ? (
          <Button
            disabled={pending || payment !== undefined}
            onClick={() =>
              run(async () => {
                onPayment({ hash: null });

                try {
                  const result = await send({ ...tx, Account: wallet.address });
                  onPayment({ hash: result.hash });
                } catch (error_) {
                  // WebAuthn refusals (the person closed the passkey prompt) come before anything is signed.
                  if (error_ instanceof DOMException) {
                    onPayment(undefined);
                  }

                  throw error_;
                }
              })
            }
          >
            <fbt desc="Agent: sign prepared payment button">Sign & send</fbt>
          </Button>
        ) : (
          <WalletRequired>
            <fbt desc="Agent: wallet needed to sign">Create a wallet to sign this payment.</fbt>
          </WalletRequired>
        )}
        <ErrorText error={error} />
      </div>
    </div>
  );
};

const Campaigns = ({
  onPrepared,
  value,
}: {
  onPrepared: (result: ToolResult) => void;
  value: JsonValue;
}) => {
  const rows = v.safeParse(v.array(campaignRow), value);
  const [amount, setAmount] = useState('1');
  const { error, pending, run } = useTask();

  if (!rows.success || rows.output.length === 0) {
    return (
      <p className="text-sm text-base-content/70">
        <fbt desc="Agent: no campaigns">There are no donation boxes yet.</fbt>
      </p>
    );
  }

  return (
    <div className="flex flex-col gap-2">
      {rows.output.some((row) => row.kind === 'RELIEF') ? (
        <XrpInput
          className="w-40"
          label={fbs('Amount to prepare', 'Agent: amount for prepared donations')}
          onChange={setAmount}
          value={amount}
        />
      ) : null}
      <ul className="divide-y divide-base-300 rounded-box bg-base-100">
        {rows.output.map((row) => (
          <li className="flex items-center justify-between gap-3 p-3" key={row.id}>
            <div className="min-w-0 flex-1">
              <a className="link font-semibold break-words" href={row.url}>
                {row.title}
              </a>
              <div className="flex flex-wrap gap-2 text-xs text-base-content/70">
                <span className="badge badge-sm">{row.kind}</span>
                {row.place || row.prefecture ? (
                  <span>{row.place ?? <PrefectureName name={row.prefecture ?? ''} />}</span>
                ) : null}
                {row.receivedXrp ? <span>{row.receivedXrp} XRP</span> : null}
                {row.donors ? (
                  <span>
                    <fbt desc="Agent: donor count">
                      <fbt:param name="count">{row.donors}</fbt:param> donors
                    </fbt>
                  </span>
                ) : null}
              </div>
            </div>
            {row.kind === 'RELIEF' ? (
              <Button
                disabled={pending}
                onClick={() =>
                  run(async () =>
                    onPrepared(await prepareDonation({ campaignId: row.id, xrp: amount })),
                  )
                }
                size="sm"
                variant="outline"
              >
                <fbt desc="Agent: prepare donation button">Prepare</fbt>
              </Button>
            ) : row.kind === 'SONAE' ? (
              <a className="btn btn-outline btn-sm" href={row.url}>
                <fbt desc="Agent: opens a 備え box, where the pledge is made on its own page">
                  Pledge here
                </fbt>
              </a>
            ) : null}
          </li>
        ))}
      </ul>
      <ErrorText error={error} />
    </div>
  );
};

export const Steps = ({
  steps,
  streaming = false,
}: {
  steps: ReadonlyArray<Step>;
  streaming?: boolean;
}) => {
  const labels = stepLabels();
  const hasRunning = steps.some((step) => step.result === undefined);
  const hasIssue = steps.some(
    (step) =>
      step.name === 'safety_guardrail' || (step.result !== undefined && 'error' in step.result),
  );

  const list = (
    <ul className="steps steps-vertical text-sm whitespace-normal">
      {steps.map((step) => {
        const failed = step.result !== undefined && 'error' in step.result;

        return (
          <li
            className={cx('step', step.result && (failed ? 'step-error' : 'step-primary'))}
            data-content={step.result ? (failed ? '✕' : '✓') : '…'}
            key={step.id}
          >
            <span className="text-left">
              {labels.get(step.name) ?? step.name}
              {step.result && 'error' in step.result ? (
                <span className="block text-xs text-error">
                  {(step.name === 'safety_guardrail' && refusalText(step.args)) ||
                    step.result.error}
                </span>
              ) : null}
              {step.name === 'safety_guardrail' && refusalAlternative(step.args) ? (
                <span className="block text-xs text-base-content/70">
                  {refusalAlternative(step.args)}
                </span>
              ) : null}
            </span>
          </li>
        );
      })}
    </ul>
  );

  // Keep steps visible while running or on error/refusal; collapse finished lookups so the answer stays in view.
  if (streaming || hasRunning || hasIssue) {
    return list;
  }

  return (
    <details className="collapse-arrow collapse rounded-box border border-base-300/70 bg-base-100/60 text-xs whitespace-normal">
      <summary className="collapse-title min-h-0 py-1.5 font-medium text-base-content/75">
        <fbt desc="Agent: collapsed summary of completed tool lookups">
          Checked <fbt:param name="count">{steps.length}</fbt:param> lookup(s)
        </fbt>
      </summary>
      <div className="collapse-content pt-0">{list}</div>
    </details>
  );
};

export const Sources = ({ steps }: { steps: ReadonlyArray<Step> }) => {
  const sources = sourcesOf(
    steps.flatMap((step) => (step.result && 'result' in step.result ? [step.result.result] : [])),
  );

  return sources.length > 0 ? (
    <div className="text-xs whitespace-normal">
      <span className="font-semibold">
        <fbt desc="Agent: sources heading">Sources</fbt>
      </span>
      <ul className="flex flex-col gap-1">
        {sources.map((source) => (
          <li className="break-all" key={source.href}>
            <a className="link" href={source.href} rel="noreferrer" target="_blank">
              {source.label}
            </a>
          </li>
        ))}
      </ul>
    </div>
  ) : null;
};

const reliefResult = v.object({
  eligible: v.boolean(),
  grants: v.array(
    v.object({
      amountRlusd: v.number(),
      donor: v.string(),
      eligible: v.boolean(),
      reason: v.string(),
    }),
  ),
  household: v.string(),
  reason: v.string(),
  totalRlusd: v.number(),
});

// Claim codes stay in this device's storage on /relief; the agent only reads the public rules.
const ReliefGrants = ({ value }: { value: JsonValue }) => {
  const parsed = v.safeParse(reliefResult, value);

  if (!parsed.success) {
    return null;
  }

  const { eligible, grants, household, reason, totalRlusd } = parsed.output;

  return (
    <div className="flex flex-col gap-2">
      <div className="flex flex-wrap items-center gap-2 text-sm">
        <span className="font-semibold">{household}</span>
        <span className={cx('badge badge-sm', eligible ? 'badge-success' : 'badge-ghost')}>
          {eligible
            ? fbs('Eligible', 'Agent relief: household is eligible badge')
            : fbs('Not eligible', 'Agent relief: household is not eligible badge')}
        </span>
        <span>{totalRlusd} RLUSD</span>
      </div>
      <p className="text-xs text-base-content/70">{reason}</p>
      {grants.length > 0 ? (
        <div className="overflow-x-auto rounded-box border border-base-300">
          <table className="table table-xs">
            <thead>
              <tr className="bg-base-200/70">
                <th>
                  <fbt desc="Agent relief table: donor column">Donor</fbt>
                </th>
                <th className="text-right">RLUSD</th>
                <th>
                  <fbt desc="Agent relief table: reason column">Why</fbt>
                </th>
              </tr>
            </thead>
            <tbody>
              {grants.map((grant) => (
                <tr
                  className={
                    grant.eligible
                      ? 'transition-colors hover:bg-base-200/50'
                      : 'opacity-60 transition-colors hover:bg-base-200/40'
                  }
                  key={grant.donor}
                >
                  <td>{grant.donor}</td>
                  <td className="text-right tabular-nums">{grant.amountRlusd}</td>
                  <td>{grant.reason}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : null}
      <a className="link self-start text-sm" href="/relief">
        <fbt desc="Agent relief: link to the relief page">Open the relief page</fbt>
      </a>
    </div>
  );
};

const reliefStatusResult = v.object({
  counts: v.object({
    claimed: v.number(),
    expired: v.number(),
    held: v.number(),
    returned: v.number(),
  }),
  url: v.string(),
});

const ReliefStatusCard = ({ value }: { value: JsonValue }) => {
  const parsed = v.safeParse(reliefStatusResult, value);

  if (!parsed.success) {
    return null;
  }

  const { counts, url } = parsed.output;

  return (
    <div className="flex flex-col gap-2 rounded-box border border-base-300 bg-base-100 p-3 text-xs">
      <div className="flex flex-wrap gap-2 tabular-nums">
        <span className="badge badge-soft badge-sm badge-info">
          <fbt desc="Agent relief status: held escrow count">
            Held <fbt:param name="count">{counts.held}</fbt:param>
          </fbt>
        </span>
        <span className="badge badge-soft badge-sm badge-success">
          <fbt desc="Agent relief status: claimed escrow count">
            Claimed <fbt:param name="count">{counts.claimed}</fbt:param>
          </fbt>
        </span>
        <span className="badge badge-soft badge-sm badge-warning">
          <fbt desc="Agent relief status: expired awaiting return count">
            Expired <fbt:param name="count">{counts.expired}</fbt:param>
          </fbt>
        </span>
        <span className="badge badge-soft badge-sm">
          <fbt desc="Agent relief status: returned escrow count">
            Returned <fbt:param name="count">{counts.returned}</fbt:param>
          </fbt>
        </span>
      </div>
      <a className="link self-start text-xs font-medium" href={url}>
        <fbt desc="Agent relief: link to the relief page">Open the relief page</fbt>
      </a>
    </div>
  );
};

export const StepView = ({
  fallback,
  onPayment,
  onPrepared,
  step,
}: {
  fallback: boolean;
  onPayment: (payment: Payment | undefined) => void;
  onPrepared: (result: ToolResult) => void;
  step: Step;
}) => {
  if (!step.result || !('result' in step.result)) {
    return null;
  }
  const value = step.result.result;

  if (step.name === 'prepare_donation') {
    return <Prepared onPayment={onPayment} payment={step.payment} value={value} />;
  }
  if (step.name === 'find_campaigns') {
    return <Campaigns onPrepared={onPrepared} value={value} />;
  }
  if (step.name === 'evaluate_relief_eligibility') {
    return <ReliefGrants value={value} />;
  }
  if (step.name === 'relief_status') {
    return <ReliefStatusCard value={value} />;
  }
  return fallback && FACT_TOOLS.has(step.name) ? (
    <ToolFacts name={step.name} value={value} />
  ) : null;
};

export const Chips = ({
  disabled,
  label,
  onPick,
  texts,
}: {
  disabled: boolean;
  label: string;
  onPick: (text: string) => void;
  texts: ReadonlyArray<string>;
}) => (
  <div aria-label={label} className="-mx-1 flex gap-2 overflow-x-auto px-1 pb-1" role="group">
    {texts.map((text) => (
      <button
        className="btn shrink-0 rounded-full btn-outline font-normal btn-sm"
        disabled={disabled}
        key={text}
        onClick={() => onPick(text)}
        type="button"
      >
        {text}
      </button>
    ))}
  </div>
);

/**
 * The chat, on /agent and in the floating dialog. `box` names the box for the starter chips; `campaignId` only tells the
 * server which box the screen shows (the server reads its title itself).
 */
