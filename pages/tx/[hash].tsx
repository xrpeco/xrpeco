import { Link } from '@void/react';
import { fbs, useLocaleContext } from 'fbtee';
import { Printer } from 'lucide-react';
import { Suspense } from 'react';
import { useListView, useRequest, useView, view, type ViewRef } from 'react-fate';
import { receiptKind } from '../../src/campaign/payout.ts';
import type { Campaign } from '../../src/fate/views.ts';
import Card from '../../src/ui/Card.tsx';
import { LedgerTime } from '../../src/ui/Ledger.tsx';
import LedgerState from '../../src/ui/LedgerState.tsx';
import QrCode from '../../src/ui/QrCode.tsx';
import Section from '../../src/ui/Section.tsx';
import { formatEscrowAmount } from '../../src/xrpl/escrow.ts';
import { explorerTx, formatXrp, useClient, useNetwork } from '../../src/xrpl/network.ts';
import { readReceipt, type Receipt, receiptParties } from '../../src/xrpl/receipt.ts';
import { formatMicro, rlusdIssuer } from '../../src/xrpl/rlusd.ts';
import useLedger from '../../src/xrpl/useLedger.ts';
import type { Props } from './[hash].server.ts';

const ReceiptCampaignView = view<Campaign>()({ account: true, id: true, title: true });

const ReceiptCampaignList = {
  items: { node: ReceiptCampaignView },
};

const Row = ({ label, children }: { children: React.ReactNode; label: React.ReactNode }) => (
  <div className="grid gap-1 border-b border-base-300 py-2 sm:grid-cols-[10rem_1fr] print:grid-cols-[10rem_1fr]">
    <dt className="text-sm text-base-content/70">{label}</dt>
    <dd className="min-w-0 break-all">{children}</dd>
  </div>
);

const CampaignLink = ({ campaign: ref }: { campaign: ViewRef<'Campaign'> }) => {
  const campaign = useView(ReceiptCampaignView, ref);

  return (
    <Link className="link" href={`/c/${campaign.id}`}>
      {campaign.title}
    </Link>
  );
};

const ReceiptCampaign = ({ accounts }: { accounts: Array<string> }) => {
  const { campaigns } = useRequest({
    campaigns: { args: { accounts, first: 1 }, list: ReceiptCampaignList },
  });

  const [items] = useListView(ReceiptCampaignList, campaigns);
  const node = items[0]?.node;

  return node ? (
    <CampaignLink campaign={node} />
  ) : (
    <span className="text-base-content/70">
      <fbt desc="Receipt: no campaign">Not a payment to or from a donation box here.</fbt>
    </span>
  );
};

// Only a validated, successful payment into a box is titled a donation receipt; a payout or anything else is not.
const ReceiptTitle = ({ kind }: { kind: ReturnType<typeof receiptKind> }) => {
  const { locale } = useLocaleContext();

  if (kind === 'payout') {
    return <fbt desc="Receipt: heading for a payment out of a donation box">Payout record</fbt>;
  }

  if (kind === 'other') {
    return (
      <fbt desc="Receipt: heading for a transaction that is not a gift to a box">
        Transaction record
      </fbt>
    );
  }

  return (
    <>
      <fbt desc="Receipt: heading">Donation receipt</fbt>
      {/* The Japanese title stays on printed receipts in other languages; in Japanese the heading already is it. */}
      {locale.startsWith('ja') ? null : (
        <span className="ml-2 text-lg text-base-content/70">寄付受領証</span>
      )}
    </>
  );
};

const BoxTitle = ({ campaign, receipt }: { campaign: ViewRef<'Campaign'>; receipt: Receipt }) => {
  const { account } = useView(ReceiptCampaignView, campaign);

  return <ReceiptTitle kind={receiptKind({ ...receipt, box: account })} />;
};

const BoxReceiptTitle = ({ receipt }: { receipt: Receipt }) => {
  const { tx } = receipt;
  const { campaigns } = useRequest({
    campaigns: {
      args: { accounts: [tx.Account, ...(tx.Destination ? [tx.Destination] : [])], first: 1 },
      list: ReceiptCampaignList,
    },
  });

  const [items] = useListView(ReceiptCampaignList, campaigns);
  const node = items[0]?.node;

  return node ? <BoxTitle campaign={node} receipt={receipt} /> : <ReceiptTitle kind="other" />;
};

// An escrow transaction names no payment, so its kind says what the amount did.
const EscrowKind = ({ type }: { type: string }) =>
  type === 'EscrowCreate' ? (
    <fbt desc="Receipt: an EscrowCreate locked money">EscrowCreate: locked in escrow</fbt>
  ) : type === 'EscrowFinish' ? (
    <fbt desc="Receipt: an EscrowFinish released money">
      EscrowFinish: released to the destination
    </fbt>
  ) : (
    <fbt desc="Receipt: an EscrowCancel returned money">EscrowCancel: returned to the owner</fbt>
  );

export default function ReceiptPage({ hash }: Props) {
  const client = useClient();
  const preset = useNetwork();
  const receipt = useLedger(() => readReceipt(client, hash, rlusdIssuer(preset.key)), hash);
  const pageUrl = typeof window === 'undefined' ? `/tx/${hash}` : window.location.href;

  return (
    <Section>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-3xl font-semibold tracking-tight">
          {receipt.status === 'ready' ? (
            <Suspense fallback={<ReceiptTitle kind="other" />}>
              <BoxReceiptTitle receipt={receipt.data} />
            </Suspense>
          ) : (
            <ReceiptTitle kind="other" />
          )}
        </h1>
        <button
          className="btn gap-2 btn-outline print:hidden"
          onClick={() => window.print()}
          type="button"
        >
          <Printer aria-hidden className="size-4" />
          <fbt desc="Receipt: print button">Print / save as PDF</fbt>
        </button>
      </div>

      <Card>
        <LedgerState read={receipt} rows={6}>
          {({ closedAt, escrow, flow, ledgerIndex, result, rlusd, tx, validated }) => (
            <div className="grid gap-6 md:grid-cols-[1fr_auto] print:grid-cols-[1fr_auto]">
              <dl>
                {escrow ? (
                  <Row label={<fbt desc="Receipt: transaction type">Type</fbt>}>
                    <EscrowKind type={tx.TransactionType} />
                  </Row>
                ) : null}
                <Row label={<fbt desc="Receipt: amount">Amount</fbt>}>
                  <span className="text-2xl font-semibold tabular-nums">
                    {escrow ? (
                      formatEscrowAmount(escrow.amount, formatXrp)
                    ) : flow ? (
                      `${formatXrp(flow.drops)} XRP`
                    ) : rlusd ? (
                      `${formatMicro(rlusd.micro)} RLUSD`
                    ) : (
                      <fbt desc="Receipt: not an XRP payment">Not an XRP payment</fbt>
                    )}
                  </span>
                </Row>
                <Row label={<fbt desc="Receipt: from">From</fbt>}>
                  <span className="font-mono text-sm">{tx.Account}</span>
                </Row>
                {escrow ? (
                  <Row label={<fbt desc="Receipt: account that owns the escrow">Escrow owner</fbt>}>
                    <span className="font-mono text-sm">{escrow.owner}</span>
                  </Row>
                ) : null}
                <Row label={<fbt desc="Receipt: to">To</fbt>}>
                  <span className="font-mono text-sm">{escrow?.to ?? tx.Destination ?? '—'}</span>
                </Row>
                <Row label={<fbt desc="Receipt: donation box">Donation box</fbt>}>
                  <Suspense
                    fallback={<span aria-hidden className="inline-block h-5 w-40 skeleton" />}
                  >
                    <ReceiptCampaign accounts={receiptParties({ escrow, tx })} />
                  </Suspense>
                </Row>
                {(flow ?? rlusd)?.message ? (
                  <Row label={<fbt desc="Receipt: message">Message</fbt>}>
                    {(flow ?? rlusd)?.message}
                  </Row>
                ) : null}
                <Row label={<fbt desc="Receipt: date">Date</fbt>}>
                  <LedgerTime ms={closedAt} />
                </Row>
                <Row label={<fbt desc="Receipt: ledger index">Ledger</fbt>}>
                  <span className="tabular-nums">{ledgerIndex ?? '—'}</span>
                </Row>
                <Row label={<fbt desc="Receipt: result">Result</fbt>}>
                  <span
                    className={
                      result === 'tesSUCCESS' && validated
                        ? 'badge h-auto badge-soft py-0.5 whitespace-normal badge-success'
                        : 'badge h-auto badge-soft py-0.5 whitespace-normal badge-warning'
                    }
                  >
                    {result ?? '—'}
                    {validated ? '' : ` (${fbs('not yet validated', 'Receipt: not validated')})`}
                  </span>
                </Row>
                <Row label={<fbt desc="Receipt: transaction hash">Transaction</fbt>}>
                  <a
                    className="link font-mono text-xs"
                    href={explorerTx(preset, hash)}
                    rel="noreferrer"
                    target="_blank"
                  >
                    {hash}
                  </a>
                </Row>
              </dl>
              <div className="flex w-40 flex-col items-center gap-2 justify-self-center">
                <QrCode
                  label={fbs('QR code of this receipt page', 'Receipt: QR alt')}
                  text={pageUrl}
                />
                <span className="text-center text-xs text-base-content/70">
                  <fbt desc="Receipt: QR caption">
                    Scan to check this receipt against the ledger
                  </fbt>
                </span>
              </div>
            </div>
          )}
        </LedgerState>
        <p className="text-xs text-base-content/70">
          <fbt desc="Receipt: disclaimer">
            This page shows a transaction recorded on the public XRP Ledger. It is not a tax receipt
            and does not certify deductibility.
          </fbt>
        </p>
      </Card>
    </Section>
  );
}
