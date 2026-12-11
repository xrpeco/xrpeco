import { fbs, useLocaleContext } from 'fbtee';
import { useQueryState } from 'nuqs';
import { useState } from 'react';
import { autofill } from 'xrp-dev/client';
import useHydrated from '../../src/lib/useHydrated.ts';
import useTask from '../../src/lib/useTask.ts';
import { Button } from '../../src/ui/Button.tsx';
import Card from '../../src/ui/Card.tsx';
import CopyText from '../../src/ui/CopyText.tsx';
import ErrorText from '../../src/ui/ErrorText.tsx';
import Input from '../../src/ui/Input.tsx';
import LedgerState from '../../src/ui/LedgerState.tsx';
import QrCode from '../../src/ui/QrCode.tsx';
import Section from '../../src/ui/Section.tsx';
import WalletRequired from '../../src/ui/WalletRequired.tsx';
import { readCredential } from '../../src/xrpl/credential.ts';
import { formatXrp, useClient } from '../../src/xrpl/network.ts';
import { parseXrplAddress } from '../../src/xrpl/schemas.ts';
import useLedger from '../../src/xrpl/useLedger.ts';
import {
  isRegisteredShop,
  readProgramVoucher,
  readVoucherBalance,
  readVoucherTerms,
  redemptionBatchTx,
} from '../../src/xrpl/voucher.ts';
import { withWallet } from '../../src/xrpl/wallet.ts';
import { useWallet } from '../../src/xrpl/walletStore.ts';

// How long the request stays valid for the issuer to approve: about an hour of ledgers at 3–4 s each.
const REQUEST_LEDGERS = 1000;

const currentSequence = async (client: ReturnType<typeof useClient>, account: string) =>
  (
    await client.request<{ account_data: { Sequence: number } }>('account_info', {
      account,
      ledger_index: 'current',
    })
  ).account_data.Sequence;

/** A shop asks the issuer to take its vouchers back for count × face XRP, in one Batch both sides sign (C). */
export default function VoucherRedeemPage() {
  const wallet = useWallet();
  const client = useClient();
  const hydrated = useHydrated();
  const { locale } = useLocaleContext();
  const [issuerParam] = useQueryState('issuer');
  const [count, setCount] = useState('');
  const [request, setRequest] = useState<string | null>(null);
  const { error, pending, run } = useTask();
  const issuer = parseXrplAddress(issuerParam ?? '')?.address ?? null;
  const shop = wallet?.address ?? null;

  const voucher = useLedger(
    issuer && shop
      ? async () => {
          const id = await readProgramVoucher(client, issuer);

          if (!id) {
            return null;
          }

          const [terms, balance, credential] = await Promise.all([
            readVoucherTerms(client, id),
            readVoucherBalance(client, id, shop),
            readCredential(client, { issuer, kind: 'SHOP', subject: shop }),
          ]);

          return {
            balance,
            faceDrops: terms.faceDrops,
            id,
            registered: isRegisteredShop(credential),
          };
        }
      : null,
    `voucher-redeem:${issuer ?? ''}:${shop ?? ''}`,
  );

  const amount = /^\d{1,7}$/.test(count) ? BigInt(count) : 0n;
  const link =
    request && hydrated && issuer
      ? `https://${window.location.host}/vouchers?issuer=${issuer}&redeem=${request}`
      : null;

  return (
    <Section
      lead={
        <fbt desc="Voucher redeem page: intro">
          A participating shop hands its vouchers back to the issuer and gets their face value in
          XRP. Both happen in one ledger transaction, so the vouchers never leave the shop without
          the XRP arriving.
        </fbt>
      }
      title={<fbt desc="Voucher redeem page: heading">Exchange vouchers for XRP</fbt>}
    >
      {!issuer ? (
        <form className="flex flex-col gap-2" method="get">
          <label className="flex flex-col gap-1 text-sm">
            <fbt desc="Voucher redeem page: issuer address field label">
              Issuer address of the voucher program (r…)
            </fbt>
            <Input
              autoComplete="off"
              className="font-mono"
              defaultValue={issuerParam ?? ''}
              name="issuer"
              pattern="r[1-9A-HJ-NP-Za-km-z]{24,34}"
              required
              spellCheck={false}
            />
          </label>
          {issuerParam ? (
            <p className="text-sm text-error" role="alert">
              <fbt desc="Voucher redeem page: the issuer in the link is not an address">
                This is not a valid XRP Ledger address.
              </fbt>
            </p>
          ) : null}
          <div className="flex flex-wrap items-center gap-3">
            <Button type="submit">
              <fbt desc="Voucher redeem page: open the issuer's redemption">Continue</fbt>
            </Button>
            <a className="link text-sm" href="/vouchers">
              <fbt desc="Voucher redeem page: link to the voucher programs page">
                Find the issuer on the vouchers page
              </fbt>
            </a>
          </div>
        </form>
      ) : !shop ? (
        <WalletRequired>
          <fbt desc="Voucher redeem page: wallet required">
            Unlock the shop&apos;s wallet to exchange its vouchers.
          </fbt>
        </WalletRequired>
      ) : (
        <Card title={<fbt desc="Voucher redeem page: request card">Request</fbt>}>
          <LedgerState read={voucher} rows={3}>
            {(found) =>
              !found || found.faceDrops === null ? (
                <p className="text-sm text-base-content/70">
                  <fbt desc="Voucher redeem page: the issuer has no voucher with a face value">
                    This issuer has no voucher with a face value. Older vouchers are paid from the
                    issuer&apos;s list of returned vouchers.
                  </fbt>
                </p>
              ) : !found.registered ? (
                <p className="text-sm text-error" role="alert">
                  <fbt desc="Voucher redeem page: the wallet is not a registered shop">
                    This wallet has no accepted, unexpired shop credential from this issuer.
                  </fbt>
                </p>
              ) : (
                <form
                  className="flex flex-col gap-3"
                  onSubmit={(event) => {
                    event.preventDefault();
                    const faceDrops = found.faceDrops;

                    if (amount === 0n || amount > found.balance || faceDrops === null) {
                      return;
                    }

                    run(async () => {
                      setRequest(null);
                      const [probe, issuerSequence] = await Promise.all([
                        // An empty Batch autofills the shop's Sequence, LastLedgerSequence and base fee.
                        autofill(client, { Account: shop, TransactionType: 'Batch' }),
                        currentSequence(client, issuer),
                      ]);

                      const tx = redemptionBatchTx({
                        baseFee: BigInt(String(probe.Fee)),
                        count: amount,
                        faceDrops,
                        id: found.id,
                        issuer,
                        issuerSequence,
                        lastLedgerSequence: Number(probe.LastLedgerSequence) + REQUEST_LEDGERS,
                        shop,
                        shopSequence: Number(probe.Sequence),
                      });

                      setRequest(await withWallet((signer) => signer.sign(tx).tx_blob));
                    });
                  }}
                >
                  <p className="text-sm">
                    <fbt desc="Voucher redeem page: how many vouchers the shop holds and their face value">
                      This shop holds{' '}
                      <fbt:param name="count">{found.balance.toLocaleString(locale)}</fbt:param>{' '}
                      vouchers worth <fbt:param name="face">{formatXrp(found.faceDrops)}</fbt:param>{' '}
                      XRP each.
                    </fbt>
                  </p>
                  <Input
                    aria-label={fbs(
                      'Number of vouchers to exchange',
                      'Voucher redeem page: count input label',
                    )}
                    inputMode="numeric"
                    onChange={(e) => setCount(e.target.value)}
                    placeholder={String(found.balance)}
                    value={count}
                  />
                  {amount > 0n ? (
                    <p className="text-sm font-semibold tabular-nums">
                      <fbt desc="Voucher redeem page: XRP the shop will receive">
                        You receive{' '}
                        <fbt:param name="xrp">{formatXrp(amount * found.faceDrops)}</fbt:param> XRP.
                      </fbt>
                    </p>
                  ) : null}
                  <Button
                    disabled={pending || amount === 0n || amount > found.balance}
                    size="sm"
                    type="submit"
                  >
                    <fbt desc="Voucher redeem page: sign the redemption request">
                      Sign the request
                    </fbt>
                  </Button>
                  <ErrorText error={error} />
                </form>
              )
            }
          </LedgerState>
        </Card>
      )}

      {link ? (
        <Card
          title={
            <fbt desc="Voucher redeem page: hand the request to the issuer">Send to the issuer</fbt>
          }
        >
          <p className="text-sm text-base-content/70">
            <fbt desc="Voucher redeem page: what happens to the signed request and when it stops applying">
              Nothing has moved yet. Give this link to the issuer: when the issuer approves it, the
              vouchers and the XRP move together. It stays valid for about an hour, and only until
              this wallet or the issuer sends another transaction first. After that, sign a new one.
            </fbt>
          </p>
          <QrCode
            label={fbs('Redemption request QR code', 'Voucher redeem page: QR code alt text')}
            text={link}
          />
          <CopyText
            label={fbs('Copy request link', 'Voucher redeem page: copy the request link')}
            text={link}
          />
        </Card>
      ) : null}
    </Section>
  );
}
