import { fbs } from 'fbtee';
import { useId, useState } from 'react';
import useTask from '../../lib/useTask.ts';
import { OWNER_RESERVE_DROPS, readAccount, spendable } from '../../xrpl/account.ts';
import { credentialCreateTx, readCredential, type CredentialKind } from '../../xrpl/credential.ts';
import { siteHost } from '../../xrpl/issuerDid.ts';
import { ACCOUNT_TX_MAX } from '../../xrpl/ledger.ts';
import { formatXrp, parseXrp, useClient } from '../../xrpl/network.ts';
import { rippleTime } from '../../xrpl/rippleTime.ts';
import { parseXrplAddress } from '../../xrpl/schemas.ts';
import { useSend } from '../../xrpl/send.ts';
import useLedger from '../../xrpl/useLedger.ts';
import {
  allowHolderTx,
  issueVoucherTx,
  readHolderVouches,
  readVoucherFundings,
  sendVoucherTx,
  voucherProgramLink,
  voucherProgramMetadata,
} from '../../xrpl/voucher.ts';
import { Button } from '../Button.tsx';
import ErrorText from '../ErrorText.tsx';
import Input from '../Input.tsx';

// Prepaid instruments usable only within 6 months of issue fall outside the Payment Services Act's prepaid chapter
// (Art. 4 (ii), Order Art. 4 (2)), so the default expiry stays inside that window.
const sixMonthsFrom = (date: Date) => {
  const end = new Date(date);
  end.setMonth(end.getMonth() + 6);
  end.setDate(end.getDate() - 1);

  return end.toLocaleDateString('sv-SE');
};

export const IssueProgramVoucher = ({
  account,
  onIssued,
  siteHosts,
}: {
  account: string;
  onIssued: () => void;
  /** `siteHostsOf(AUTH_ORIGINS)`: the link written to the ledger names the first. */
  siteHosts: ReadonlyArray<string>;
}) => {
  const client = useClient();
  const { send } = useSend();
  const { error, pending, run } = useTask();
  const [title, setTitle] = useState('');
  const [face, setFace] = useState('');
  const [count, setCount] = useState('');
  const [box, setBox] = useState('');
  const [today] = useState(() => new Date());
  const [expiry, setExpiry] = useState(() => sixMonthsFrom(today));
  const boxName = useId();
  const faceDrops = parseXrp(face);
  const planned = /^\d{1,7}$/.test(count) ? BigInt(count) : 0n;

  // The boxes that funded this account; one named in the issuance makes it that box's voucher once the box's own
  // funding payment is on the ledger too (`isBoxVoucher`).
  const funding = useLedger(async () => {
    const [state, { rows, truncated }] = await Promise.all([
      readAccount(client, account),
      readVoucherFundings(client, account),
    ]);

    return {
      boxes: [...new Set(rows.map((row) => row.campaignId))],
      // The issuance itself keeps one more owner reserve aside.
      free: spendable(state) - OWNER_RESERVE_DROPS,
      truncated,
    };
  }, account);

  const free = funding.status === 'ready' ? funding.data.free : null;
  const needed = faceDrops === null ? null : planned * faceDrops;
  const short = free !== null && needed !== null && needed > free;

  return (
    <div className="flex flex-col gap-3">
      <Input
        aria-label={fbs('Voucher program name', 'Voucher program: title input label')}
        maxLength={60}
        onChange={(e) => setTitle(e.target.value)}
        placeholder={fbs('e.g. Local Meal Voucher', 'Voucher program: title placeholder')}
        value={title}
      />
      <Input
        aria-label={fbs(
          'XRP a shop gets for one voucher',
          'Voucher program: face value of one voucher in XRP',
        )}
        inputMode="decimal"
        onChange={(e) => setFace(e.target.value)}
        placeholder="1"
        value={face}
      />
      <Input
        aria-label={fbs(
          'Number of vouchers (the ledger caps it)',
          'Voucher program: planned number of vouchers, the MPT maximum',
        )}
        inputMode="numeric"
        onChange={(e) => setCount(e.target.value)}
        placeholder="500"
        value={count}
      />
      <Input
        aria-label={fbs(
          'Vouchers expire on',
          'Organizer: date after which the issuer locks the vouchers and takes unspent ones back',
        )}
        min={today.toLocaleDateString('sv-SE')}
        onChange={(e) => setExpiry(e.target.value)}
        type="date"
        value={expiry}
      />
      {funding.status === 'ready' && funding.data.boxes.length > 0 ? (
        <fieldset className="flex flex-wrap gap-2">
          <legend className="text-sm">
            <fbt desc="Voucher program: choose the donation box this voucher is for">
              Donation box this voucher is for
            </fbt>
          </legend>
          {['', ...funding.data.boxes].map((id) => (
            <label className="flex items-center gap-1 text-sm" key={id}>
              <input
                checked={box === id}
                className="radio radio-sm"
                name={boxName}
                onChange={() => setBox(id)}
                type="radio"
              />
              {id ? (
                <span className="font-mono">/c/{id}</span>
              ) : (
                <fbt desc="Voucher program: the voucher is not for any donation box">None</fbt>
              )}
            </label>
          ))}
        </fieldset>
      ) : null}
      {funding.status === 'ready' && funding.data.truncated ? (
        <p className="text-xs text-base-content/70" role="status">
          <fbt desc="Voucher program: only the newest part of the issuer's history was read for box funding payments">
            Only this account&apos;s newest{' '}
            <fbt:param name="count">{String(ACCOUNT_TX_MAX)}</fbt:param> transactions were read, so
            an older funding payment from a box may be missing.
          </fbt>
        </p>
      ) : null}
      {needed !== null && free !== null ? (
        <p className={`text-xs ${short ? 'text-error' : 'text-base-content/70'}`}>
          <fbt desc="Voucher program: XRP needed for every voucher at face value versus XRP held">
            Needs <fbt:param name="needed">{formatXrp(needed)}</fbt:param> XRP to pay every voucher
            at face value; this account has <fbt:param name="free">{formatXrp(free)}</fbt:param> XRP
            free.
          </fbt>
        </p>
      ) : null}
      <Button
        disabled={
          pending ||
          !title.trim() ||
          !faceDrops ||
          planned === 0n ||
          !expiry ||
          short ||
          free === null
        }
        onClick={() =>
          run(async () => {
            if (!faceDrops || free === null) {
              return;
            }

            const metadata = voucherProgramMetadata({
              box: box || undefined,
              expiresAtRipple: rippleTime(new Date(`${expiry}T23:59:59`)),
              faceDrops,
              link: voucherProgramLink(siteHost(siteHosts, window.location.host), account),
              title: title.trim(),
            });

            await send(
              issueVoucherTx({ count: planned, fundingDrops: free, issuer: account, metadata }),
            );
            onIssued();
          })
        }
      >
        <fbt desc="Organizer: issue voucher button">Issue vouchers (MPT)</fbt>
      </Button>
      <p className="text-xs text-base-content/70">
        <fbt desc="Voucher program: what the ledger enforces for a new voucher">
          Only accounts this issuer allows can hold the vouchers, and no more than the number above
          can ever be handed out. After expiry, you lock the remaining vouchers and take them back
          to this issuer account.
        </fbt>
      </p>
      <p className="text-xs text-base-content/70">
        <fbt desc="Voucher program: XRP reserve the issuance and each holder keep aside">
          The issuance is one ledger object on this account and keeps{' '}
          <fbt:param name="reserve">{formatXrp(OWNER_RESERVE_DROPS)}</fbt:param> XRP aside until it
          is destroyed. Each person who accepts the vouchers keeps the same reserve aside in their
          own wallet.
        </fbt>
      </p>
      <ErrorText error={error} />
    </div>
  );
};

/** The issuer's half of a holder's allowance (tfMPTRequireAuth): only for a recipient or shop it vouched for. */
export const AllowHolder = ({ account, voucherId }: { account: string; voucherId: string }) => {
  const client = useClient();
  const { send } = useSend();
  const { error, pending, run } = useTask();
  const [holder, setHolder] = useState('');
  const [done, setDone] = useState(false);

  return (
    <form
      className="flex flex-col gap-2"
      onSubmit={(event) => {
        event.preventDefault();
        const parsedHolder = parseXrplAddress(holder);

        if (!parsedHolder) {
          return;
        }

        run(async () => {
          setDone(false);

          await send(
            allowHolderTx({
              credentials: await readHolderVouches(client, account, parsedHolder.address),
              holder: parsedHolder.address,
              id: voucherId,
              issuer: account,
            }),
          );
          setHolder('');
          setDone(true);
        });
      }}
    >
      <h3 className="font-semibold">
        <fbt desc="Organizer: heading of the form that allows an account to hold the vouchers">
          Allow a recipient or shop to hold vouchers
        </fbt>
      </h3>
      <p className="text-xs text-base-content/70">
        <fbt desc="Organizer: who can be allowed to hold vouchers, and the order of steps">
          The account accepts the voucher in its wallet first. Only an account that accepted this
          issuer&apos;s recipient or shop credential can be allowed.
        </fbt>
      </p>
      <Input
        aria-label={fbs('Address to allow', 'Organizer: address to allow to hold vouchers')}
        autoCapitalize="off"
        autoCorrect="off"
        className="font-mono"
        onChange={(e) => setHolder(e.target.value)}
        placeholder="r…"
        spellCheck={false}
        value={holder}
      />
      <Button
        disabled={pending || !parseXrplAddress(holder)}
        size="sm"
        type="submit"
        variant="soft"
      >
        <fbt desc="Organizer: allow an account to hold vouchers button">Allow</fbt>
      </Button>
      {done ? (
        <span className="badge badge-soft badge-success" role="status">
          <fbt desc="Organizer: the account may now hold vouchers">Allowed</fbt>
        </span>
      ) : null}
      <ErrorText error={error} />
    </form>
  );
};

export const IssueCredential = ({ account, link }: { account: string; link: string }) => {
  const { send } = useSend();
  const { error, pending, run } = useTask();
  const [subject, setSubject] = useState('');
  const [kind, setKind] = useState<CredentialKind>('UKETORI');
  const [done, setDone] = useState(false);

  const kindName = useId();

  return (
    <form
      className="flex flex-col gap-4"
      onSubmit={(event) => {
        event.preventDefault();
        const parsedSubject = parseXrplAddress(subject);

        if (!parsedSubject) {
          return;
        }

        run(async () => {
          setDone(false);
          await send(
            credentialCreateTx({
              issuer: account,
              kind,
              link,
              subject: parsedSubject.address,
            }),
          );
          setSubject('');
          setDone(true);
        });
      }}
    >
      <h3 className="font-semibold">
        <fbt desc="Organizer: credential heading">Issue a credential</fbt>
      </h3>
      <Input
        aria-label={fbs('Recipient address', 'Organizer: credential subject label')}
        autoCapitalize="off"
        autoCorrect="off"
        className="font-mono"
        onChange={(e) => setSubject(e.target.value)}
        placeholder="r…"
        spellCheck={false}
        value={subject}
      />
      <div className="join" role="radiogroup">
        {(['UKETORI', 'SHOP'] as const).map((value) => (
          <input
            aria-label={
              value === 'UKETORI'
                ? fbs(
                    'Voucher recipient',
                    'Credential kind: chosen by a box to receive its vouchers',
                  )
                : fbs('Participating shop', 'Credential kind: participating shop')
            }
            checked={kind === value}
            className="btn join-item btn-sm"
            key={value}
            name={kindName}
            onChange={() => setKind(value)}
            type="radio"
          />
        ))}
      </div>
      <p className="text-xs text-base-content/70">
        <fbt desc="Organizer: XRP reserve a credential holds back and who pays it">
          Until the recipient accepts it, the credential keeps{' '}
          <fbt:param name="reserve">{formatXrp(OWNER_RESERVE_DROPS)}</fbt:param> XRP of this account
          aside. Once accepted, the recipient&apos;s account holds it and the reserve moves there.
        </fbt>
      </p>
      <Button
        disabled={pending || !parseXrplAddress(subject)}
        size="sm"
        type="submit"
        variant="soft"
      >
        <fbt desc="Organizer: issue credential button">Issue</fbt>
      </Button>
      {done ? (
        <p className="alert alert-soft text-sm alert-success" role="status">
          <fbt desc="Organizer: credential issued">
            Issued. The recipient accepts it in their wallet.
          </fbt>
        </p>
      ) : null}
      <ErrorText error={error} />
    </form>
  );
};

export const Distribute = ({ account, voucherId }: { account: string; voucherId: string }) => {
  const client = useClient();
  const { send } = useSend();
  const { error, pending, run } = useTask();
  const [holder, setHolder] = useState('');
  const [count, setCount] = useState('');
  const amount = /^\d{1,7}$/.test(count) ? BigInt(count) : 0n;

  return (
    <form
      className="flex flex-col gap-4"
      onSubmit={(event) => {
        event.preventDefault();
        const parsedHolder = parseXrplAddress(holder);

        if (!parsedHolder) {
          return;
        }

        run(async () => {
          const credential = await readCredential(client, {
            issuer: account,
            kind: 'UKETORI',
            subject: parsedHolder.address,
          });

          if (!credential?.accepted) {
            throw new Error(
              fbs(
                'This recipient has not accepted the box’s recipient credential yet.',
                'Organizer: credential missing',
              ),
            );
          }

          await send(
            sendVoucherTx({
              count: amount,
              from: account,
              id: voucherId,
              to: parsedHolder.address,
            }),
          );
          setCount('');
        });
      }}
    >
      <h3 className="font-semibold">
        <fbt desc="Organizer: distribute heading">Hand out vouchers</fbt>
      </h3>
      <Input
        aria-label={fbs('Recipient address', 'Organizer: voucher recipient label')}
        autoCapitalize="off"
        autoCorrect="off"
        className="font-mono"
        onChange={(e) => setHolder(e.target.value)}
        placeholder="r…"
        spellCheck={false}
        value={holder}
      />
      <Input
        aria-label={fbs('Number of vouchers', 'Organizer: voucher count label')}
        inputMode="numeric"
        onChange={(e) => setCount(e.target.value)}
        placeholder="500"
        value={count}
      />
      <Button
        disabled={pending || amount === 0n || !parseXrplAddress(holder)}
        size="sm"
        type="submit"
      >
        <fbt desc="Organizer: send vouchers button">Send</fbt>
      </Button>
      <ErrorText error={error} />
    </form>
  );
};
