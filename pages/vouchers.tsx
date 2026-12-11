import { Link } from '@void/react';
import { fbs, useLocaleContext } from 'fbtee';
import { Ticket } from 'lucide-react';
import { useQueryState } from 'nuqs';
import { Suspense, useState } from 'react';
import { ErrorBoundary } from 'react-error-boundary';
import { useListView, useRequest, useView, view, type ViewRef } from 'react-fate';
import type { Campaign } from '../src/fate/views.ts';
import useHydrated from '../src/lib/useHydrated.ts';
import { Button, buttonClasses } from '../src/ui/Button.tsx';
import Card from '../src/ui/Card.tsx';
import CopyText from '../src/ui/CopyText.tsx';
import Input from '../src/ui/Input.tsx';
import LedgerState from '../src/ui/LedgerState.tsx';
import { VoucherProgramControls } from '../src/ui/OrganizerPanel.tsx';
import Section from '../src/ui/Section.tsx';
import VoucherOptIn from '../src/ui/VoucherOptIn.tsx';
import WalletRequired from '../src/ui/WalletRequired.tsx';
import { ACCOUNT_TX_MAX } from '../src/xrpl/ledger.ts';
import { explorerTx, formatXrp, useClient, useNetwork } from '../src/xrpl/network.ts';
import { rippleDate } from '../src/xrpl/rippleTime.ts';
import { parseXrplAddress } from '../src/xrpl/schemas.ts';
import useLedger from '../src/xrpl/useLedger.ts';
import {
  isBoxVoucher,
  readProgramVoucher,
  readVoucherFundings,
  readVoucherTerms,
  type VoucherFunding,
  voucherProgramLink,
  type VoucherTerms,
} from '../src/xrpl/voucher.ts';
import { useWallet } from '../src/xrpl/walletStore.ts';
import type { Props } from './vouchers.server.ts';

const FundingCampaignView = view<Campaign>()({ account: true, id: true });

// An unknown box id throws NOT_FOUND; the caller's boundary hides that row, like a sender mismatch.
const FundingRow = ({ row, terms }: { row: VoucherFunding; terms: VoucherTerms | null }) => {
  const { campaign: ref } = useRequest(
    { campaign: { id: row.campaignId, view: FundingCampaignView } },
    { mode: 'stale-while-revalidate', timeout: 15_000 },
  );
  const campaign = useView(FundingCampaignView, ref);
  const preset = useNetwork();

  // The memo's box name is only a claim; the box's own account must have sent the payment.
  if (campaign.account !== row.from) {
    return null;
  }

  return (
    <li className="flex flex-wrap items-center justify-between gap-2 border-b border-dashed border-base-300 pb-2 last:border-b-0">
      <div className="flex flex-col gap-0.5">
        <Link className="link font-medium" href={`/c/${row.campaignId}`}>
          /c/{row.campaignId}
        </Link>
        {terms && isBoxVoucher({ box: campaign, fundings: [row], terms }) ? (
          <span className="badge badge-soft badge-sm badge-success">
            <fbt desc="Vouchers page: the voucher names this box and the box funded the issuer">
              This box&apos;s voucher
            </fbt>
          </span>
        ) : null}
        {row.note ? <span className="text-xs text-base-content/70">{row.note}</span> : null}
        <span className="font-mono text-xs break-all text-base-content/70">
          <fbt desc="Vouchers page: label before the account that sent a funding payment">from</fbt>{' '}
          {row.from}
        </span>
      </div>
      <div className="flex items-center gap-3 font-mono text-xs">
        <span className="font-semibold tabular-nums">{formatXrp(row.drops)} XRP</span>
        <a
          className="link text-base-content/70"
          href={explorerTx(preset, row.hash)}
          rel="noreferrer"
          target="_blank"
        >
          {row.hash.slice(0, 10)}…
        </a>
      </div>
    </li>
  );
};

const IssuerBoxView = view<Campaign>()({ account: true, id: true, title: true });
const IssuerBoxList = { items: { node: IssuerBoxView } };

const IssuerBoxTitle = ({ box: ref }: { box: ViewRef<'Campaign'> }) => {
  const box = useView(IssuerBoxView, ref);

  return (
    <Link className="link" href={`/c/${box.id}`}>
      {box.title}
    </Link>
  );
};

const SeparateIssuer = () => (
  <fbt desc="Vouchers page: intro explaining account separation from donation boxes">
    MPT vouchers are issued from their own XRPL account, kept separate from donation boxes. Each
    funding payment from a box is listed below with the account that sent it, so you can check it on
    the ledger.
  </fbt>
);

// The separation is the program's rule, not something the ledger enforces: an issuer address can be a box's own.
const IssuerCheck = ({ issuer }: { issuer: string }) => {
  const { campaigns } = useRequest({
    campaigns: { args: { accounts: [issuer], first: 1 }, list: IssuerBoxList },
  });
  const [items] = useListView(IssuerBoxList, campaigns);
  const box = items[0]?.node;

  return box ? (
    <strong className="font-medium text-base-content">
      <fbt desc="Vouchers page: warning that the inspected voucher issuer is itself a donation box account; the param links to the box">
        This issuer address is the account of the donation box{' '}
        <fbt:param name="box">
          <IssuerBoxTitle box={box} />
        </fbt:param>, so its vouchers are not kept separate from that box&apos;s money.
      </fbt>
    </strong>
  ) : (
    <SeparateIssuer />
  );
};

const Terms = ({ issuer, terms }: { issuer: string; terms: VoucherTerms }) => {
  const { locale } = useLocaleContext();

  return (
    <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1 text-sm">
      {terms.faceDrops === null ? null : (
        <>
          <dt className="text-base-content/70">
            <fbt desc="Vouchers page: label of the XRP a shop gets per voucher">Face value</fbt>
          </dt>
          <dd className="tabular-nums">{formatXrp(terms.faceDrops)} XRP</dd>
        </>
      )}
      {terms.expiresAtRipple === null ? null : (
        <>
          <dt className="text-base-content/70">
            <fbt desc="Vouchers page: label of the voucher's expiry date">Use by</fbt>
          </dt>
          <dd>{rippleDate(terms.expiresAtRipple).toLocaleDateString(locale)}</dd>
        </>
      )}
      {terms.box === null ? null : (
        <>
          <dt className="text-base-content/70">
            <fbt desc="Vouchers page: label of the donation box the issuance names">For box</fbt>
          </dt>
          <dd>
            <Link className="link font-mono" href={`/c/${terms.box}`}>
              /c/{terms.box}
            </Link>
          </dd>
        </>
      )}
      {terms.faceDrops === null ? null : (
        <dd className="col-span-2">
          <Link
            className={buttonClasses({ size: 'sm', variant: 'outline' })}
            href={`/vouchers/redeem?issuer=${issuer}`}
          >
            <fbt desc="Vouchers page: link for shops to exchange vouchers for XRP">
              Shops: exchange vouchers for XRP
            </fbt>
          </Link>
        </dd>
      )}
    </dl>
  );
};

export default function VouchersPage({ siteHosts }: Props) {
  const wallet = useWallet();
  const hydrated = useHydrated();
  const client = useClient();
  const [issuerParam, setIssuerParam] = useQueryState('issuer');
  // A shop's signed request from /vouchers/redeem; only the issuer's own wallet can approve it.
  const [redeem] = useQueryState('redeem');
  const [lookup, setLookup] = useState(issuerParam ?? '');
  const [invalid, setInvalid] = useState(false);

  const inspectedIssuer = parseXrplAddress(issuerParam ?? '')?.address ?? null;
  const isOwner = Boolean(wallet && inspectedIssuer && wallet.address === inspectedIssuer);

  const voucher = useLedger(
    inspectedIssuer ? () => readProgramVoucher(client, inspectedIssuer) : null,
    `voucher-program:${inspectedIssuer ?? ''}`,
  );

  const funding = useLedger(
    inspectedIssuer ? () => readVoucherFundings(client, inspectedIssuer) : null,
    `voucher-funding:${inspectedIssuer ?? ''}`,
  );

  const voucherId = voucher.status === 'ready' ? voucher.data : null;
  const terms = useLedger(
    voucherId ? () => readVoucherTerms(client, voucherId) : null,
    `voucher-terms:${voucherId ?? ''}`,
  );
  const readTerms = terms.status === 'ready' ? terms.data : null;

  // The host is the browser's; before hydration the server HTML must match, so the link appears only afterwards.
  const shareUrl =
    inspectedIssuer && hydrated
      ? `https://${voucherProgramLink(window.location.host, inspectedIssuer)}`
      : null;

  return (
    <Section
      lead={
        inspectedIssuer ? (
          <Suspense fallback={null}>
            <IssuerCheck issuer={inspectedIssuer} />
          </Suspense>
        ) : (
          <SeparateIssuer />
        )
      }
      title={<fbt desc="Vouchers page: heading">MPT Voucher Program</fbt>}
    >
      <Card
        title={
          <>
            <Ticket aria-hidden className="size-5 text-primary" />
            <fbt desc="Vouchers page: inspect an issuer card">Voucher issuer account</fbt>
          </>
        }
      >
        <div className="flex flex-wrap items-end gap-2">
          <div className="min-w-48 flex-1">
            <Input
              aria-label={fbs('Voucher issuer address', 'Vouchers page: issuer lookup label')}
              autoCapitalize="off"
              autoCorrect="off"
              className="font-mono"
              onChange={(e) => {
                setLookup(e.target.value);
                setInvalid(false);
              }}
              placeholder={wallet?.address ?? 'r…'}
              spellCheck={false}
              value={lookup}
            />
          </div>
          <Button
            onClick={() => {
              const value = lookup.trim();
              const parsed = parseXrplAddress(value);
              if (parsed) {
                void setIssuerParam(parsed.address);
              } else if (value === '') {
                void setIssuerParam(null);
              } else {
                setInvalid(true);
              }
            }}
            variant="outline"
          >
            <fbt desc="Vouchers page: load issuer button">Inspect</fbt>
          </Button>
          {wallet ? (
            <Button
              onClick={() => {
                setInvalid(false);
                setLookup(wallet.address);
                void setIssuerParam(wallet.address);
              }}
              size="sm"
              variant="ghost"
            >
              <fbt desc="Vouchers page: fill in this device's wallet as the issuer to inspect">
                Use my wallet
              </fbt>
            </Button>
          ) : null}
        </div>
        {invalid ? (
          <p className="text-sm text-error">
            <fbt desc="Vouchers page: error when the issuer input is not an XRPL address">
              That is not an XRPL address.
            </fbt>
          </p>
        ) : null}
        {shareUrl ? (
          <div className="flex flex-wrap items-center gap-2 text-xs text-base-content/70">
            <span className="font-mono break-all">{shareUrl}</span>
            <CopyText
              label={fbs('Copy link', 'Vouchers page: copy program link')}
              text={shareUrl}
            />
          </div>
        ) : null}
      </Card>

      {inspectedIssuer && readTerms ? (
        <Card title={<fbt desc="Vouchers page: the voucher's terms card">Terms</fbt>}>
          <Terms issuer={inspectedIssuer} terms={readTerms} />
        </Card>
      ) : null}

      {redeem && !isOwner ? (
        <p className="alert alert-soft text-sm alert-info" role="status">
          <fbt desc="Vouchers page: a redemption request link opened without the issuer's wallet">
            This is a shop&apos;s redemption request. Open it on the device with the issuer&apos;s
            wallet to approve it.
          </fbt>
        </p>
      ) : null}

      {!inspectedIssuer ? (
        <WalletRequired>
          <fbt desc="Vouchers page: need wallet or issuer param">
            Create or unlock a dedicated voucher issuer wallet, or enter an issuer address above to
            inspect and opt in to its MPT vouchers.
          </fbt>
        </WalletRequired>
      ) : isOwner ? (
        <Card title={<fbt desc="Vouchers page: issuer controls">Manage your voucher program</fbt>}>
          <VoucherProgramControls
            account={inspectedIssuer}
            redeem={redeem}
            siteHosts={siteHosts}
            voucher={voucher}
          />
        </Card>
      ) : (
        <Card
          title={<fbt desc="Vouchers page: opt-in card">Receive vouchers from this issuer</fbt>}
        >
          <LedgerState read={voucher} rows={2}>
            {(voucherId) =>
              voucherId && wallet ? (
                <VoucherOptIn holder={wallet.address} voucherId={voucherId} />
              ) : voucherId ? (
                <WalletRequired>
                  <fbt desc="Vouchers page: wallet required to opt in">
                    Create or unlock your wallet to opt in to this MPT voucher.
                  </fbt>
                </WalletRequired>
              ) : (
                <p className="text-sm text-base-content/70">
                  <fbt desc="Vouchers page: no issuance found">
                    No standalone MPT voucher issuance found on this account yet.
                  </fbt>
                </p>
              )
            }
          </LedgerState>
        </Card>
      )}

      {inspectedIssuer ? (
        <Card
          title={
            <fbt desc="Vouchers page: funding transfers heading">
              On-ledger funding from donation boxes
            </fbt>
          }
        >
          <LedgerState read={funding} rows={2}>
            {({ rows, truncated }) => (
              <>
                {rows.length === 0 ? (
                  <p className="text-sm text-base-content/70">
                    <fbt desc="Vouchers page: no box funding transfers yet">
                      No donation box funding transfers (voucher-fund memo) recorded yet.
                    </fbt>
                  </p>
                ) : (
                  <ul className="flex flex-col gap-2 text-sm">
                    {rows.map((row) => (
                      <ErrorBoundary fallback={null} key={row.hash}>
                        <Suspense fallback={null}>
                          <FundingRow row={row} terms={readTerms} />
                        </Suspense>
                      </ErrorBoundary>
                    ))}
                  </ul>
                )}
                {truncated ? (
                  <p className="text-xs text-base-content/70" role="status">
                    <fbt desc="Voucher program: only the newest part of the issuer's history was read for box funding payments">
                      Only this account&apos;s newest{' '}
                      <fbt:param name="count">{String(ACCOUNT_TX_MAX)}</fbt:param> transactions were
                      read, so an older funding payment from a box may be missing.
                    </fbt>
                  </p>
                ) : null}
              </>
            )}
          </LedgerState>
        </Card>
      ) : null}
    </Section>
  );
}
