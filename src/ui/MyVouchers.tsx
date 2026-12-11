import { Link } from '@void/react';
import { fbs, useLocaleContext } from 'fbtee';
import { type ReactNode, useState } from 'react';
import useTask from '../lib/useTask.ts';
import { OWNER_RESERVE_DROPS } from '../xrpl/account.ts';
import {
  credentialDeleteTx,
  readCredential,
  readMyCredentials,
  type Credential,
  type CredentialKind,
} from '../xrpl/credential.ts';
import { utf8FromHex } from '../xrpl/hex.ts';
import { vouchedKind } from '../xrpl/issuers.ts';
import { ACCOUNT_TX_MAX, MAX_PAGES, readAccountTx } from '../xrpl/ledger.ts';
import { formatXrp, useClient } from '../xrpl/network.ts';
import { rippleDate } from '../xrpl/rippleTime.ts';
import { parseXrplAddress } from '../xrpl/schemas.ts';
import { useSend } from '../xrpl/send.ts';
import useLedger from '../xrpl/useLedger.ts';
import {
  authorizeVoucherTx,
  isVoucherExpired,
  readCanHold,
  readVoucherTerms,
  readVouchers,
  returnedToPool,
  sendVoucherTx,
  unauthorizeVoucherTx,
  voucherIssuer,
} from '../xrpl/voucher.ts';
import { Button } from './Button.tsx';
import ErrorText from './ErrorText.tsx';
import Input from './Input.tsx';
import useTrustedIssuers from './useTrustedIssuers.ts';

const KIND_LABELS: Record<CredentialKind, () => ReactNode> = {
  DAIRI: () => <fbt desc="Credential kind: may claim aid on someone's behalf">Proxy claimer</fbt>,
  JUMIN: () => (
    <fbt desc="Credential kind: verified resident of a municipality">Verified resident</fbt>
  ),
  KAIHO: () => (
    <fbt desc="Credential kind: xrpeco's verifier states a box's pledges were released">
      Pledges released
    </fbt>
  ),
  KIGAN: () => (
    <fbt desc="Credential kind: a donation box's record of a thousand cranes">
      Thousand cranes complete
    </fbt>
  ),
  RISAI: () => <fbt desc="Credential kind: disaster victim">Disaster certificate</fbt>,
  SENBAZURU: () => (
    <fbt desc="Credential kind: a donation box's thank-you crane">Thank-you crane</fbt>
  ),
  SHOP: () => <fbt desc="Credential kind: participating shop">Participating shop</fbt>,
  UKETORI: () => (
    <fbt desc="Credential kind: chosen by a voucher issuer to receive its vouchers">
      Voucher recipient
    </fbt>
  ),
};

export const CredentialLabel = ({ credential }: { credential: Credential }) => {
  const trusted = useTrustedIssuers();
  const kind = vouchedKind(credential, trusted);
  const label = kind ? KIND_LABELS[kind] : undefined;

  return label ? (
    label()
  ) : (
    <span className="font-mono">
      {utf8FromHex(credential.CredentialType) ?? credential.CredentialType}
    </span>
  );
};

const Credentials = ({ address }: { address: string }) => {
  const client = useClient();
  const { send } = useSend();
  const { error, pending, run } = useTask();
  const credentials = useLedger(() => readMyCredentials(client, address), address);

  if (credentials.status !== 'ready' || credentials.data.length === 0) {
    return null;
  }

  // Accepting a credential is done in one place, `Receivables`; this list shows what the wallet holds and deletes.
  const remove = (credential: Credential) =>
    run(async () => {
      await send(
        credentialDeleteTx({
          issuer: credential.Issuer,
          sender: address,
          subject: address,
          type: credential.CredentialType,
        }),
      );
      credentials.reload();
    });

  return (
    <div className="flex flex-col gap-4">
      <h2 className="text-xl font-semibold">
        <fbt desc="Wallet: credentials heading">Credentials</fbt>
      </h2>
      <ul className="flex flex-col gap-2">
        {credentials.data.map((credential) => (
          <li
            className="flex flex-wrap items-center gap-3"
            key={`${credential.Issuer}:${credential.CredentialType}`}
          >
            <span className="badge h-auto max-w-full badge-soft badge-sm break-all">
              <CredentialLabel credential={credential} />
            </span>
            <span className="min-w-0 font-mono text-xs break-all">{credential.Issuer}</span>
            {credential.expired ? (
              <span className="badge badge-soft badge-xs badge-warning">
                <fbt desc="Wallet: badge on a credential past its expiration">Expired</fbt>
              </span>
            ) : null}
            <Button disabled={pending} onClick={() => remove(credential)} size="xs" variant="ghost">
              <fbt desc="Wallet: delete credential button">Delete</fbt>
            </Button>
          </li>
        ))}
      </ul>
      <ErrorText error={error} />
    </div>
  );
};

const SendVoucher = ({
  address,
  id,
  onDone,
}: {
  address: string;
  id: string;
  onDone: () => void;
}) => {
  const client = useClient();
  const { send } = useSend();
  const { error, pending, run } = useTask();
  const [to, setTo] = useState('');
  const [count, setCount] = useState('');
  const [warning, setWarning] = useState(false);
  const amount = /^\d{1,7}$/.test(count) ? BigInt(count) : 0n;
  const issuer = voucherIssuer(id);

  return (
    <form
      className="flex flex-wrap items-center gap-2"
      onSubmit={(event) => {
        event.preventDefault();
        const parsedTo = parseXrplAddress(to);

        if (!parsedTo) {
          return;
        }

        const destination = parsedTo.address;
        run(async () => {
          if (!warning && destination !== issuer) {
            const shop = await readCredential(client, {
              issuer,
              kind: 'SHOP',
              subject: destination,
            });

            if (!shop?.accepted || shop.expired) {
              setWarning(true);

              return;
            }
          }

          await send(sendVoucherTx({ count: amount, from: address, id, to: destination }));
          setTo('');
          setCount('');
          setWarning(false);
          onDone();
        });
      }}
    >
      <Input
        aria-label={fbs('Shop address', 'Wallet: voucher destination label')}
        autoCapitalize="off"
        autoCorrect="off"
        className="font-mono sm:w-64"
        onChange={(e) => {
          setTo(e.target.value);
          setWarning(false);
        }}
        placeholder="r…"
        spellCheck={false}
        value={to}
      />
      <Input
        aria-label={fbs('Number of vouchers', 'Wallet: voucher count label')}
        className="w-24"
        inputMode="numeric"
        onChange={(e) => setCount(e.target.value)}
        value={count}
      />
      <Button
        disabled={pending || amount === 0n || !parseXrplAddress(to)}
        size="sm"
        type="submit"
        variant="soft"
      >
        {warning ? (
          <fbt desc="Wallet: send vouchers anyway">Send anyway</fbt>
        ) : (
          <fbt desc="Wallet: send vouchers button">Pay with vouchers</fbt>
        )}
      </Button>
      {warning ? (
        <div className="alert w-full alert-soft text-sm alert-warning" role="alert">
          <fbt desc="Wallet: not a participating shop">
            This address is not a participating shop of the campaign that issued these vouchers.
          </fbt>
        </div>
      ) : null}
      <ErrorText error={error} />
    </form>
  );
};

const UnauthorizeVoucher = ({
  address,
  id,
  onDone,
}: {
  address: string;
  id: string;
  onDone: () => void;
}) => {
  const { send } = useSend();
  const { error, pending, run } = useTask();

  return (
    <div className="flex flex-col gap-1">
      <Button
        className="w-fit"
        disabled={pending}
        onClick={() =>
          run(async () => {
            await send(unauthorizeVoucherTx(address, id));
            onDone();
          })
        }
        size="sm"
        variant="outline"
      >
        <fbt desc="Wallet: stop holding an empty voucher and get its XRP owner reserve back">
          Remove and recover the{' '}
          <fbt:param name="reserve">{formatXrp(OWNER_RESERVE_DROPS)}</fbt:param> XRP reserve
        </fbt>
      </Button>
      <ErrorText error={error} />
    </div>
  );
};

const ISSUANCE_ID_RE = /^[0-9a-fA-F]{48}$/;

const AuthorizeVoucher = ({ address, onDone }: { address: string; onDone: () => void }) => {
  const client = useClient();
  const { send } = useSend();
  const { error, pending, run } = useTask();
  const [issuanceId, setIssuanceId] = useState('');
  const cleanId = issuanceId.trim().toUpperCase();
  const valid = ISSUANCE_ID_RE.test(cleanId);

  return (
    <form
      className="flex flex-wrap items-center gap-2"
      onSubmit={(event) => {
        event.preventDefault();

        if (!valid) {
          return;
        }

        run(async () => {
          if (!(await readCanHold(client, cleanId, address))) {
            throw new Error(
              fbs(
                'Only people this issuer chose as voucher recipients, and its shops, can hold these vouchers. Accept its recipient or shop credential in your wallet first.',
                'Voucher opt-in: this wallet has no credential that lets the issuer allow it',
              ),
            );
          }

          await send(authorizeVoucherTx(address, cleanId));
          setIssuanceId('');
          onDone();
        });
      }}
    >
      <Input
        aria-label={fbs(
          'Voucher number (48 characters, from the issuer)',
          'Wallet: input for the number of the voucher to accept',
        )}
        autoCapitalize="off"
        autoCorrect="off"
        className="font-mono sm:w-80"
        onChange={(e) => setIssuanceId(e.target.value)}
        placeholder={fbs(
          'The 48-character number the issuer gave you',
          'Wallet: placeholder of the voucher number input',
        )}
        spellCheck={false}
        value={issuanceId}
      />
      <Button disabled={pending || !valid} size="sm" type="submit" variant="soft">
        <fbt desc="Wallet: allow this wallet to hold a voucher; holding it locks an XRP owner reserve">
          Allow receiving (<fbt:param name="reserve">{formatXrp(OWNER_RESERVE_DROPS)}</fbt:param>{' '}
          XRP reserve)
        </fbt>
      </Button>
      <ErrorText error={error} />
    </form>
  );
};

const Vouchers = ({ address }: { address: string }) => {
  const client = useClient();
  const { locale } = useLocaleContext();

  const vouchers = useLedger(async () => {
    const held = await Promise.all(
      (await readVouchers(client, address)).map(async (voucher) => {
        const terms = await readVoucherTerms(client, voucher.id).catch(() => ({
          box: null,
          expiresAtRipple: null,
          faceDrops: null,
          locked: false,
          name: null,
          requireAuth: false,
        }));

        // Locked for this holder alone, or the whole issuance (the expiry lock).
        return { ...voucher, ...terms, locked: voucher.locked || terms.locked };
      }),
    );

    // The holder's own history shows the issuer's clawbacks: read it only when something has expired.
    let truncated = false;
    const history = held.some(({ expiresAtRipple }) => isVoucherExpired(expiresAtRipple))
      ? await readAccountTx(client, address, MAX_PAGES, (_entries, more) => {
          truncated = more;
        })
      : [];

    return held.map((voucher) => ({
      ...voucher,
      returned: returnedToPool({
        entries: history,
        expiresAtRipple: voucher.expiresAtRipple,
        holder: address,
        id: voucher.id,
        issuer: voucherIssuer(voucher.id),
      }),
      // Older entries were left unread: a return to the pool may be among them.
      returnsPartial: truncated && isVoucherExpired(voucher.expiresAtRipple),
    }));
  }, address);

  return (
    <div className="flex flex-col gap-4">
      <h2 className="text-xl font-semibold">
        <fbt desc="Wallet: vouchers heading">Vouchers</fbt>
      </h2>
      <AuthorizeVoucher address={address} onDone={vouchers.reload} />
      {vouchers.status === 'ready'
        ? vouchers.data.map(
            ({
              allowed,
              count,
              expiresAtRipple,
              faceDrops,
              id,
              locked,
              name,
              requireAuth,
              returned,
              returnsPartial,
            }) => (
              <div className="card border-base-300 bg-base-100 card-sm card-border" key={id}>
                <div className="card-body">
                  <p className="text-2xl font-semibold tabular-nums">× {String(count)}</p>
                  <p className="text-sm font-medium break-all">{name ?? voucherIssuer(id)}</p>
                  {faceDrops === null ? null : (
                    <p className="flex flex-wrap gap-x-2 text-xs text-base-content/70">
                      <span>
                        <fbt desc="Wallet: XRP a shop gets for one voucher">
                          A shop gets <fbt:param name="xrp">{formatXrp(faceDrops)}</fbt:param> XRP
                          for each voucher.
                        </fbt>
                      </span>
                      <Link className="link" href={`/vouchers/redeem?issuer=${voucherIssuer(id)}`}>
                        <fbt desc="Wallet: link for shops to exchange vouchers for XRP">
                          Shops exchange them here
                        </fbt>
                      </Link>
                    </p>
                  )}
                  {requireAuth && !allowed ? (
                    <span className="badge badge-soft badge-warning" role="status">
                      {count > 0n ? (
                        <fbt desc="Wallet: the issuer withdrew this wallet's allowance to hold the voucher">
                          The issuer withdrew this wallet&apos;s allowance
                        </fbt>
                      ) : (
                        <fbt desc="Wallet: the issuer has not yet allowed this wallet to hold the voucher">
                          Waiting for the issuer to allow this wallet
                        </fbt>
                      )}
                    </span>
                  ) : null}
                  {locked ? (
                    <p className="text-xs text-warning" role="status">
                      <fbt desc="Wallet: the issuer locked this wallet's vouchers">
                        The issuer locked these vouchers. They can only go back to the issuer.
                      </fbt>
                    </p>
                  ) : null}
                  {expiresAtRipple === null ? null : (
                    <p className="text-xs text-base-content/70">
                      {isVoucherExpired(expiresAtRipple) ? (
                        <fbt desc="Wallet: the voucher expired on this date">
                          Expired on{' '}
                          <fbt:param name="date">
                            {rippleDate(expiresAtRipple).toLocaleDateString(locale)}
                          </fbt:param>
                        </fbt>
                      ) : (
                        <fbt desc="Wallet: the voucher can be used until this date">
                          Use by{' '}
                          <fbt:param name="date">
                            {rippleDate(expiresAtRipple).toLocaleDateString(locale)}
                          </fbt:param>
                        </fbt>
                      )}
                    </p>
                  )}
                  {returned > 0n ? (
                    <span className="badge badge-soft badge-info" role="status">
                      <fbt desc="Wallet: unspent vouchers the issuer took back at expiry">
                        <fbt:param name="count">{String(returned)}</fbt:param> returned to the
                        issuer
                      </fbt>
                    </span>
                  ) : null}
                  {returnsPartial ? (
                    <p className="text-xs text-base-content/70" role="status">
                      <fbt desc="Wallet: only the newest part of the wallet's history was read for the issuer's expiry take-backs">
                        Only this wallet&apos;s newest{' '}
                        <fbt:param name="count">{String(ACCOUNT_TX_MAX)}</fbt:param> transactions
                        were read, so an earlier return to the issuer may be missing.
                      </fbt>
                    </p>
                  ) : null}
                  {count === 0n ? (
                    <UnauthorizeVoucher address={address} id={id} onDone={vouchers.reload} />
                  ) : requireAuth && !allowed ? null : (
                    <SendVoucher address={address} id={id} onDone={vouchers.reload} />
                  )}
                </div>
              </div>
            ),
          )
        : null}
    </div>
  );
};

export default function MyVouchers({ address }: { address: string }) {
  return (
    <>
      <Credentials address={address} />
      <Vouchers address={address} />
    </>
  );
}
