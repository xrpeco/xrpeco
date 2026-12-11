import { Link } from '@void/react';
import { fbs } from 'fbtee';
import type { ReactNode } from 'react';
import { KIGAN_COUNT, readKigan } from '../src/campaign/kigan.ts';
import { LEDGER_CONCURRENCY } from '../src/directory/directory.ts';
import { hanko, readHankoHistory, stampStatesOf } from '../src/hanko/hanko.ts';
import { type Reported, reportedBox } from '../src/hanko/reported.ts';
import { mapLimit } from '../src/lib/mapLimit.ts';
import { buttonClasses } from '../src/ui/Button.tsx';
import EcoMark from '../src/ui/EcoMark.tsx';
import HankoStamp, { PAPER, SHU } from '../src/ui/HankoStamp.tsx';
import Input from '../src/ui/Input.tsx';
import LedgerState from '../src/ui/LedgerState.tsx';
import Section from '../src/ui/Section.tsx';
import { OWNER_RESERVE_DROPS, readAccount } from '../src/xrpl/account.ts';
import { readCredential } from '../src/xrpl/credential.ts';
import {
  type HankoStampBook,
  type HankoStampState,
  hankoStampMetadataUrl,
  hankoStampStateTag,
  readHankoStampNfts,
  stampAction,
} from '../src/xrpl/hankoNft.ts';
import { formatXrp, shortAddress, useClient, useNetwork } from '../src/xrpl/network.ts';
import { formatMicro, rlusdIssuer } from '../src/xrpl/rlusd.ts';
import useLedger from '../src/xrpl/useLedger.ts';
import { useWallet } from '../src/xrpl/walletStore.ts';
import type { Props } from './hanko.server.ts';

type BookTotals = {
  boxes: number;
  collected: number;
  cranes: number;
  drops: bigint;
  rlusdMicro: bigint;
};

// One page per stamp; phones swipe through the fold one page at a time, wider screens see a spread of two.
const PAGE =
  'flex w-[84%] shrink-0 snap-center flex-col gap-2 transition duration-200 hover:-translate-y-0.5 sm:w-1/2 sm:snap-start motion-reduce:transition-none motion-reduce:hover:translate-y-0';

const Folds = ({ children, label }: { children: ReactNode; label: string }) => (
  <ol
    aria-label={label}
    tabIndex={0}
    className="mx-auto flex w-full max-w-3xl snap-x snap-mandatory gap-1 overflow-x-auto overscroll-x-contain rounded-box bg-base-200/70 p-3 pb-4 shadow-inner sm:gap-0 sm:p-5"
  >
    {children}
  </ol>
);

const Cover = ({ address, totals }: { address: string | null; totals?: BookTotals }) => (
  <li className={PAGE}>
    <div className="relative flex aspect-[2/3] flex-row-reverse justify-between gap-3 overflow-hidden rounded-l-box border border-warning/40 bg-neutral p-4 text-neutral-content shadow-lg">
      <svg
        aria-hidden
        className="pointer-events-none absolute inset-0 size-full text-warning opacity-20"
        xmlns="http://www.w3.org/2000/svg"
      >
        <defs>
          <pattern height="28" id="hanko-brocade" patternUnits="userSpaceOnUse" width="28">
            <path d="M14 0L28 14L14 28L0 14Z" fill="none" stroke="currentColor" strokeWidth="0.9" />
            <circle cx="14" cy="14" fill="currentColor" r="1.8" />
          </pattern>
        </defs>
        <rect fill="url(#hanko-brocade)" height="100%" width="100%" />
      </svg>
      <div
        aria-hidden
        className="pointer-events-none absolute inset-2 rounded-field border border-warning/45"
      />
      <div className="relative z-10 flex h-fit flex-col items-center border-2 border-warning bg-base-100 px-1.5 py-2 text-base-content shadow-md">
        <span className="border border-secondary/40 px-1.5 py-3 font-serif text-lg font-bold tracking-[0.4em] [writing-mode:vertical-rl]">
          <fbt desc="Hankocho: title strip on the book cover (判子帳 in Japanese)">Stamp book</fbt>
        </span>
      </div>
      <div className="relative z-10 flex min-w-0 flex-1 flex-col justify-between gap-3 pl-1 text-sm">
        <div className="flex flex-col gap-1.5">
          <EcoMark className="size-10 text-warning" />
          <span className="font-mono text-[0.7rem] tracking-[0.25em] text-warning/90">
            xrpeco · 回向
          </span>
          {totals && totals.collected > 0 ? (
            <span className="badge w-fit border-warning/50 bg-warning/15 font-mono badge-xs text-[0.65rem] text-warning">
              XLS-46 · {totals.collected}/{totals.boxes}
            </span>
          ) : null}
        </div>
        <div className="flex flex-col gap-2 rounded-box border border-warning/25 bg-neutral/80 p-2.5 backdrop-blur-[1px]">
          {address ? (
            <span className="font-mono text-xs text-warning">{shortAddress(address)}</span>
          ) : null}
          {totals ? (
            <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-0.5 text-xs tabular-nums">
              <dt className="opacity-70">
                <fbt desc="Hanko cover: number of donation boxes stamped">Boxes</fbt>
              </dt>
              <dd className="font-semibold">{totals.boxes}</dd>
              <dt className="opacity-70">
                <fbt desc="Hanko cover: number of gifts (one crane per gift)">Cranes</fbt>
              </dt>
              <dd className="font-semibold">{totals.cranes}</dd>
              <dt className="opacity-70">XRP</dt>
              <dd className="font-semibold break-all text-warning">{formatXrp(totals.drops)}</dd>
              {totals.rlusdMicro > 0n ? (
                <>
                  <dt className="opacity-70">RLUSD</dt>
                  <dd className="font-semibold break-all text-warning">
                    {formatMicro(totals.rlusdMicro)}
                  </dd>
                </>
              ) : null}
            </dl>
          ) : null}
        </div>
      </div>
    </div>
  </li>
);

const BlankPage = () => (
  <li className={PAGE}>
    <svg aria-hidden className="block h-auto w-full" viewBox="0 0 300 450">
      <rect fill={PAPER} height={450} width={300} />
      <rect
        fill="none"
        height={120}
        rx={14}
        stroke={SHU}
        strokeDasharray="6 6"
        strokeWidth={3}
        width={120}
        x={90}
        y={176}
      />
    </svg>
  </li>
);

// The call to action sits above the book, so a phone sees it before the tall cover.
const EmptyBook = ({ address }: { address: string | null }) => (
  <div className="flex flex-col gap-4">
    <div className="alert alert-soft alert-info" role="note">
      <p className="text-sm">
        <fbt desc="Hanko: empty book">Give to any box to receive your first stamp.</fbt>
      </p>
      <Link className={buttonClasses({ className: 'w-fit', size: 'sm' })} href="/">
        <fbt desc="Hanko: browse donation boxes">See donation boxes</fbt>
      </Link>
    </div>
    <Folds label={fbs('Stamp book', 'Hankocho: accessible name of the book')}>
      <Cover address={address} />
      <BlankPage />
    </Folds>
  </div>
);

const Book = ({
  address,
  campaigns,
  gateway,
  isOwner,
  siteHosts,
  verifier,
}: {
  address: string;
  campaigns: Props['campaigns'];
  gateway: string;
  isOwner: boolean;
  siteHosts: Props['siteHosts'];
  verifier: Props['verifier'];
}) => {
  const client = useClient();
  const network = useNetwork();
  const issuer = rlusdIssuer(network.key);

  const book = useLedger(async () => {
    if ((await readAccount(client, address)).status === 'missing') {
      return {
        complete: true,
        reported: new Map<string, Reported | null>(),
        stampNfts: { stamps: new Map(), unreadable: [] } satisfies HankoStampBook,
        stamps: [],
      };
    }

    const [history, stampNfts] = await Promise.all([
      readHankoHistory(client, address),
      readHankoStampNfts(client, address, { gateway, siteHosts }),
    ]);

    const stamps = hanko(address, history.entries, campaigns, { rlusdIssuer: issuer });

    // Only boxes the index already counts at a thousand gifts can hold a 満願 record, so the others cost nothing.
    const resolved = await mapLimit(stamps, LEDGER_CONCURRENCY, async (stamp) => ({
      kigan:
        (stamp.campaign.gifts ?? 0) >= KIGAN_COUNT
          ? (
              await readKigan(client, {
                account: stamp.campaign.account,
                campaign: stamp.campaign.id,
                openedAt: new Date(stamp.campaign.createdAt).getTime(),
              })
            ).record
          : null,
      stamp,
    }));

    // A stamp is marked when its box holds the crane xrpeco's verifier issued to it: read from the ledger per box.
    const reported = new Map(
      verifier === null
        ? []
        : await mapLimit(stamps, LEDGER_CONCURRENCY, async ({ campaign }) => {
            const held = await readCredential(client, {
              issuer: verifier,
              kind: 'SENBAZURU',
              subject: campaign.account,
            }).catch(() => null);

            return [campaign.id, reportedBox(campaign, held, verifier)] as const;
          }),
    );

    return { complete: history.complete, reported, stampNfts, stamps: resolved };
  }, `${address}:${issuer}`);

  return (
    <LedgerState read={book} rows={4}>
      {({ complete, reported, stampNfts, stamps }) => {
        const totals: BookTotals = {
          boxes: stamps.length,
          collected: stamps.filter(({ stamp }) => stampNfts.stamps.has(stamp.campaign.id)).length,
          cranes: stamps.reduce((total, { stamp }) => total + stamp.count, 0),
          drops: stamps.reduce((total, { stamp }) => total + stamp.drops, 0n),
          rlusdMicro: stamps.reduce((total, { stamp }) => total + (stamp.rlusdMicro ?? 0n), 0n),
        };

        return stamps.length === 0 ? (
          <EmptyBook address={address} />
        ) : (
          <div className="flex flex-col gap-6">
            <div className="stats w-full stats-vertical border border-base-300 bg-base-100 shadow-sm sm:stats-horizontal">
              <div className="stat px-4 py-3">
                <div className="stat-title text-xs">
                  <fbt desc="Hanko cover: number of donation boxes stamped">Boxes</fbt>
                </div>
                <div className="stat-value text-xl tabular-nums">{totals.boxes}</div>
              </div>
              <div className="stat px-4 py-3">
                <div className="stat-title text-xs">
                  <fbt desc="Hanko cover: number of gifts (one crane per gift)">Cranes</fbt>
                </div>
                <div className="stat-value text-xl tabular-nums">{totals.cranes}</div>
              </div>
              <div className="stat px-4 py-3">
                <div className="stat-title text-xs">XRP</div>
                <div className="stat-value text-xl tabular-nums">{formatXrp(totals.drops)}</div>
              </div>
              {totals.rlusdMicro > 0n ? (
                <div className="stat px-4 py-3">
                  <div className="stat-title text-xs">RLUSD</div>
                  <div className="stat-value text-xl tabular-nums">
                    {formatMicro(totals.rlusdMicro)}
                  </div>
                </div>
              ) : null}
            </div>
            {complete ? null : (
              <div className="alert alert-soft alert-info" role="status">
                <p className="text-sm">
                  <fbt desc="Hanko: the stamp book totals count only the newest part of a long ledger history">
                    These totals count your newest 2,000 transactions only. Older gifts are not
                    included.
                  </fbt>
                </p>
              </div>
            )}
            {stampNfts.unreadable.length > 0 ? (
              <div className="alert alert-soft alert-warning" role="status">
                <p className="text-sm">
                  <fbt desc="Hanko: some stamp NFTs could not be read from IPFS, so no new stamp is minted until they load">
                    <fbt:plural count={stampNfts.unreadable.length} many="stamps" showCount="yes">
                      stamp
                    </fbt:plural>{' '}
                    could not be loaded. New stamps wait until they load, so no box gets two.
                  </fbt>
                </p>
              </div>
            ) : null}
            <Folds label={fbs('Stamp book', 'Hankocho: accessible name of the book')}>
              <Cover address={address} totals={totals} />
              {stamps.map(({ kigan, stamp }) => {
                const stampReported = reported.get(stamp.campaign.id) ?? null;
                const stampState: HankoStampState = {
                  ...stampStatesOf(stamp),
                  reported: stampReported !== null,
                };
                const nft = stampNfts.stamps.get(stamp.campaign.id) ?? null;

                return (
                  <HankoStamp
                    className={PAGE}
                    key={stamp.campaign.id}
                    kigan={kigan}
                    nftControl={{
                      action: isOwner
                        ? stampAction({
                            latestStateTag: hankoStampStateTag(stampState),
                            nft,
                            unreadable: stampNfts.unreadable.length,
                          })
                        : 'none',
                      address,
                      boxId: stamp.campaign.id,
                      metadataUrl: nft ? hankoStampMetadataUrl(nft.uri, gateway) : null,
                      nft,
                      // `reload` keeps the book on screen while it reads again; a new key would unmount the
                      // stamp and drop the hash of the send it just made.
                      onUpdated: book.reload,
                    }}
                    reported={stampReported}
                    stamp={stamp}
                  />
                );
              })}
            </Folds>
            {isOwner ? (
              <p className="text-xs text-base-content/70">
                <fbt desc="Hanko: XRP reserve a stamp NFT holds back in the wallet">
                  Each stamp you collect goes into an NFT page of this wallet, which keeps{' '}
                  <fbt:param name="reserve">{formatXrp(OWNER_RESERVE_DROPS)}</fbt:param> XRP of its
                  balance aside (one page holds up to 32 NFTs). Updating a stamp later costs only
                  the network fee.
                </fbt>
              </p>
            ) : null}
          </div>
        );
      }}
    </LedgerState>
  );
};

export default function HankoPage({
  address: shared,
  badAddress,
  campaigns,
  gateway,
  siteHosts,
  verifier,
}: Props) {
  const wallet = useWallet();
  const address = shared ?? wallet?.address ?? null;

  return (
    <Section
      lead={
        <fbt desc="Hankocho: explanation">
          Every donation box you give to presses a unique red stamp into your personal stamp book.
          The book is read directly from the public XRP Ledger, so anyone can verify it.
        </fbt>
      }
      title={<fbt desc="Hankocho: page heading">Stamp book</fbt>}
    >
      {badAddress ? (
        <div className="alert alert-soft alert-error" role="alert">
          <fbt desc="Hanko: invalid address in link">
            This link does not contain a valid address.
          </fbt>
        </div>
      ) : null}

      {address ? (
        <>
          <p className="flex flex-wrap items-center gap-2 text-sm">
            <span className="font-mono break-all">{address}</span>
            {shared ? null : (
              <Link className="link" href={`/hanko?address=${address}`}>
                <fbt desc="Hanko: link to the shareable page of this book">Link to share</fbt>
              </Link>
            )}
          </p>
          <Book
            address={address}
            campaigns={campaigns}
            gateway={gateway}
            isOwner={wallet?.address === address}
            siteHosts={siteHosts}
            verifier={verifier}
          />
        </>
      ) : (
        <>
          <EmptyBook address={null} />
          <Link className="link text-sm" href="/wallet">
            <fbt desc="Hanko: go to wallet">Create a wallet</fbt>
          </Link>
        </>
      )}

      <form action="/hanko" className="flex w-full max-w-xl flex-col gap-1" method="get">
        <label className="text-sm text-base-content/70" htmlFor="hanko-address">
          <fbt desc="Hanko: label of the field that opens another person's book">
            Open someone’s book by address
          </fbt>
        </label>
        <div className="join w-full">
          <Input
            autoCapitalize="off"
            autoCorrect="off"
            className="join-item min-w-0 flex-1 font-mono"
            id="hanko-address"
            name="address"
            placeholder="r…"
            required
            spellCheck={false}
          />
          <button className="btn join-item" type="submit">
            <fbt desc="Hanko: open book by address">Open</fbt>
          </button>
        </div>
      </form>
    </Section>
  );
}
