import { fbs, useLocaleContext } from 'fbtee';
import { useState } from 'react';
import { decode, type TxJson } from 'xrp-dev/codec';
import { ledgerResultText } from '../../lib/formatError.ts';
import { mapLimit } from '../../lib/mapLimit.ts';
import useTask from '../../lib/useTask.ts';
import { readAccount, spendable } from '../../xrpl/account.ts';
import { sendInBatches } from '../../xrpl/batch.ts';
import {
  CREDENTIALS,
  readCredential,
  readIssuedCredentials,
  type LedgerCredential,
} from '../../xrpl/credential.ts';
import { readAccountTx } from '../../xrpl/ledger.ts';
import { formatXrp, parseXrp, useClient } from '../../xrpl/network.ts';
import { rippleDate } from '../../xrpl/rippleTime.ts';
import { parseXrplAddress } from '../../xrpl/schemas.ts';
import { useSend } from '../../xrpl/send.ts';
import useLedger from '../../xrpl/useLedger.ts';
import {
  approveRedemption,
  canPayReturn,
  clawbackVoucherTx,
  endedHolders,
  expiredClawbacks,
  expiredReturnTxs,
  isRegisteredShop,
  isVoucherExpired,
  readRedemptionCurrent,
  readRedemptionLanded,
  readRedemptionRequest,
  readVoucherHolders,
  readVoucherTerms,
  redemptionOutcome,
  redeemMemo,
  returnedVouchers,
  submitRedemption,
  withdrawHolderTx,
  type ReturnedVoucher,
} from '../../xrpl/voucher.ts';
import { withWallet } from '../../xrpl/wallet.ts';
import { batchFailure } from '../batchFailure.ts';
import { Button } from '../Button.tsx';
import ErrorText from '../ErrorText.tsx';
import Input from '../Input.tsx';

const RedeemRow = ({
  account,
  faceDrops,
  shop,
  voucher,
}: {
  account: string;
  faceDrops: bigint | null;
  shop: LedgerCredential | null;
  voucher: ReturnedVoucher;
}) => {
  const { send } = useSend();
  const { error, pending, run } = useTask();
  // A face-value voucher is owed exactly count × face; an older one has no face, so the organizer enters the amount.
  const [xrp, setXrp] = useState(() =>
    faceDrops === null ? '' : formatXrp(voucher.count * faceDrops),
  );
  const [paidHere, setPaid] = useState(false);
  // The ledger may report the voucher paid after this row first showed it unpaid.
  const paid = voucher.redeemed || paidHere;
  const drops = parseXrp(xrp);
  const registered = isRegisteredShop(shop);
  const payable = canPayReturn(voucher, shop);

  return (
    <li className="flex flex-wrap items-center gap-2">
      <span className="font-mono text-xs break-all">{voucher.from}</span>
      <span className="tabular-nums">× {String(voucher.count)}</span>
      {registered ? (
        <span className="badge badge-soft badge-info">
          <fbt desc="Organizer: registered shop badge">Registered shop</fbt>
        </span>
      ) : (
        <span className="badge badge-soft badge-warning">
          <fbt desc="Organizer: not a registered shop badge">Not a registered shop</fbt>
        </span>
      )}
      {paid ? (
        <span className="badge badge-soft badge-success" role="status">
          <fbt desc="Organizer: redeemed">Paid</fbt>
        </span>
      ) : !payable ? (
        <p className="w-full text-xs text-base-content/70">
          <fbt desc="Organizer: no payout without shop credential">
            Nothing is paid out to an address without the shop credential.
          </fbt>
        </p>
      ) : (
        <>
          <Input
            aria-label={fbs('XRP to pay the shop', 'Organizer: redeem amount label')}
            className="w-28"
            inputMode="decimal"
            onChange={(e) => setXrp(e.target.value)}
            value={xrp}
          />
          <Button
            disabled={pending || !drops}
            onClick={() =>
              run(async () => {
                if (!drops) {
                  return;
                }

                await send({
                  Account: account,
                  Amount: String(drops),
                  Destination: voucher.from,
                  Memos: [redeemMemo(voucher.hash)],
                  TransactionType: 'Payment',
                });
                setPaid(true);
              })
            }
            size="sm"
            variant="soft"
          >
            <fbt desc="Organizer: redeem button">Pay in XRP</fbt>
          </Button>
        </>
      )}
      <ErrorText error={error} />
    </li>
  );
};

export const Redeem = ({ account, voucherId }: { account: string; voucherId: string }) => {
  const client = useClient();

  const returned = useLedger(async () => {
    const [entries, { faceDrops }] = await Promise.all([
      readAccountTx(client, account),
      readVoucherTerms(client, voucherId),
    ]);
    const vouchers = returnedVouchers(account, voucherId, entries);
    const senders = [...new Set(vouchers.map((voucher) => voucher.from))];

    const credentials = await mapLimit(senders, 4, (subject) =>
      readCredential(client, { issuer: account, kind: 'SHOP', subject }),
    );

    const shops = new Map<string, LedgerCredential | null>(
      senders.map((subject, index): [string, LedgerCredential | null] => [
        subject,
        credentials[index] ?? null,
      ]),
    );

    return vouchers.map((voucher) => ({
      faceDrops,
      shop: shops.get(voucher.from) ?? null,
      voucher,
    }));
  }, `${account}:${voucherId}`);

  const rows = returned.status === 'ready' ? returned.data : [];

  return (
    <div className="flex flex-col gap-2">
      <h3 className="font-semibold">
        <fbt desc="Organizer: redeem heading">Vouchers sent back to this account</fbt>
      </h3>
      {rows.length === 0 ? (
        <p className="text-sm text-base-content/70">
          <fbt desc="Organizer: nothing to redeem">None yet.</fbt>
        </p>
      ) : (
        <ul className="flex flex-col gap-2">
          {rows.map(({ faceDrops, shop, voucher }) => (
            <RedeemRow
              account={account}
              faceDrops={faceDrops}
              key={voucher.hash}
              shop={shop}
              voucher={voucher}
            />
          ))}
        </ul>
      )}
      <p className="text-xs text-base-content/70">
        <fbt desc="Organizer: redeem transparency">
          Each payment carries the voucher transaction in a memo and shows up in the public list
          above.
        </fbt>
      </p>
    </div>
  );
};

// The link was damaged, edited or made for another voucher; whichever check failed, the remedy is a new request.
const readRequest = (...args: Parameters<typeof readRedemptionRequest>) => {
  try {
    return readRedemptionRequest(...args);
  } catch (error) {
    throw new Error(
      fbs(
        'This link is not a valid redemption request for this voucher: it may be cut off or changed. Nothing was sent. Ask the shop to sign a new one.',
        'Organizer: a redemption link that does not decode, is not signed by the shop, or does not trade at face value',
      ),
      { cause: error },
    );
  }
};

/** The issuer's side of a shop's redemption request (`/vouchers/redeem`): check it, then co-sign and send it. */
export const ApproveRedemption = ({
  account,
  blob,
  voucherId,
}: {
  account: string;
  blob: string;
  voucherId: string;
}) => {
  const client = useClient();
  const { locale } = useLocaleContext();
  const { error, pending, run } = useTask();
  const [paid, setPaid] = useState(false);

  const check = useLedger(
    async () => {
      const { faceDrops } = await readVoucherTerms(client, voucherId);

      if (faceDrops === null) {
        throw new Error(
          fbs(
            'This voucher has no face value, so its shops are paid from the list of returned vouchers.',
            'Organizer: a redemption request for an older voucher without a face value',
          ),
        );
      }

      const request = readRequest(blob, { faceDrops, id: voucherId, issuer: account });
      const [shop, issuer, current] = await Promise.all([
        readCredential(client, { issuer: account, kind: 'SHOP', subject: request.shop }),
        readAccount(client, account),
        readRedemptionCurrent(client, request, account),
      ]);
      // Reopening an approved request's link must not call it out of date with nothing moved.
      const landed = !current && (await readRedemptionLanded(client, blob));

      return {
        available: spendable(issuer),
        current,
        landed,
        request,
        shop: isRegisteredShop(shop),
      };
    },
    `${voucherId}:${blob.slice(-24)}`,
  );

  if (check.status === 'error') {
    return <ErrorText error={check.error} />;
  }

  if (check.status !== 'ready') {
    return null;
  }

  const { available, current, landed, request, shop } = check.data;
  const done = paid || landed;
  const affordable = available >= request.drops;
  const outdated = fbs(
    'This request is out of date: this account or the shop sent another transaction after it was signed, or its time ran out. Nothing moved. Ask the shop to sign a new one.',
    'Organizer: a redemption request that can no longer land and must be signed again',
  );

  const approve = () =>
    run(async () => {
      // Something sent since the page loaded (another approval, a lock) would make the Batch land with neither leg.
      if (!(await readRedemptionCurrent(client, request, account))) {
        check.reload();

        throw new Error(outdated);
      }

      const signer = await withWallet((wallet) => wallet.signBatch(decode(blob)));
      const results = await submitRedemption(client, approveRedemption(blob, signer)).catch(
        (error: unknown) => {
          // The outer Batch's own engine code; anything else (no signal, a node error) keeps its message.
          const code = error instanceof Error ? /^te[cfmlr][A-Z_]+/.exec(error.message) : null;

          throw code
            ? new Error(
                fbs(
                  [
                    'Neither the vouchers nor the XRP moved. ',
                    fbs.param('result', ledgerResultText(code[0])),
                  ],
                  'Organizer: the ledger refused a redemption; the param says why, with its XRPL result code',
                ),
              )
            : error;
        },
      );
      const outcome = redemptionOutcome(results);

      if (outcome === 'refused') {
        throw new Error(
          fbs(
            'The ledger refused this exchange, so neither the vouchers nor the XRP moved. Check that the shop still holds the vouchers and this account has the XRP, then ask the shop to sign a new request.',
            'Organizer: the ledger applied neither leg of a redemption',
          ),
        );
      }

      if (outcome === 'unknown') {
        check.reload();

        throw new Error(
          fbs(
            'The exchange was sent, but its result could not be read yet. Wait for the status above before approving again.',
            'Organizer: a redemption was sent but its result could not be read',
          ),
        );
      }

      setPaid(true);
    });

  return (
    <div className="flex flex-col gap-2">
      <h3 className="font-semibold">
        <fbt desc="Organizer: heading of a shop's redemption request to approve">
          Redemption request from a shop
        </fbt>
      </h3>
      <p className="font-mono text-xs break-all">{request.shop}</p>
      <p className="text-sm">
        <fbt desc="Organizer: what a redemption request trades, in one transaction">
          <fbt:param name="count">{request.count.toLocaleString(locale)}</fbt:param> vouchers back
          to this account for <fbt:param name="xrp">{formatXrp(request.drops)}</fbt:param> XRP to
          the shop, both in one transaction: either both move or neither does.
        </fbt>
      </p>
      {shop ? null : (
        <p className="text-sm text-error" role="alert">
          <fbt desc="Organizer: a redemption request from an address without the shop credential">
            This address has no accepted, unexpired shop credential from this issuer.
          </fbt>
        </p>
      )}
      {done || affordable ? null : (
        <p className="text-sm text-error" role="alert">
          <fbt desc="Organizer: the issuer cannot pay a redemption request">
            This account has only <fbt:param name="xrp">{formatXrp(available)}</fbt:param> XRP free
            to pay with.
          </fbt>
        </p>
      )}
      {done || current ? null : (
        <p className="text-sm text-error" role="alert">
          {outdated}
        </p>
      )}
      {done ? (
        <span className="badge badge-soft badge-success" role="status">
          <fbt desc="Organizer: the redemption landed">Paid</fbt>
        </span>
      ) : (
        <Button disabled={pending || !shop || !affordable || !current} onClick={approve} size="sm">
          <fbt desc="Organizer: co-sign and send a shop's redemption request">Approve and pay</fbt>
        </Button>
      )}
      <ErrorText error={error} />
    </div>
  );
};

export const ClawbackVoucher = ({ account, voucherId }: { account: string; voucherId: string }) => {
  const { send } = useSend();
  const { error, pending, run } = useTask();
  const [holder, setHolder] = useState('');
  const [count, setCount] = useState('');
  const [done, setDone] = useState(false);
  const amount = /^\d{1,7}$/.test(count) ? BigInt(count) : 0n;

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
            clawbackVoucherTx({
              count: amount,
              holder: parsedHolder.address,
              id: voucherId,
              issuer: account,
            }),
          );
          setCount('');
          setDone(true);
        });
      }}
    >
      <h3 className="font-semibold">
        <fbt desc="Organizer: heading of the form that takes misused vouchers back">
          Take back misused vouchers (Clawback)
        </fbt>
      </h3>
      <Input
        aria-label={fbs(
          'Address to take vouchers from',
          'Organizer: clawback holder address label',
        )}
        autoCapitalize="off"
        autoCorrect="off"
        className="font-mono"
        onChange={(e) => setHolder(e.target.value)}
        placeholder="r…"
        spellCheck={false}
        value={holder}
      />
      <Input
        aria-label={fbs('Number of vouchers to take back', 'Organizer: clawback count label')}
        inputMode="numeric"
        onChange={(e) => setCount(e.target.value)}
        placeholder="10"
        value={count}
      />
      <Button
        disabled={pending || amount === 0n || !parseXrplAddress(holder)}
        size="sm"
        type="submit"
        variant="destructive"
      >
        <fbt desc="Organizer: clawback submit button">Run Clawback</fbt>
      </Button>
      {done ? (
        <span className="badge badge-soft badge-success" role="status">
          <fbt desc="Organizer: vouchers were taken back">Taken back</fbt>
        </span>
      ) : null}
      <ErrorText error={error} />
    </form>
  );
};

// Independent Batches: one holder's failure never holds back the others.
const sendEach = async (
  sendBatch: ReturnType<typeof useSend>['sendBatch'],
  txs: ReadonlyArray<TxJson>,
) => {
  const { error, results } = await sendInBatches(sendBatch, txs);

  if (error) {
    throw error;
  }

  const failure = batchFailure(results, txs.length);

  if (failure) {
    throw failure;
  }
};

// The issuer key stays in the organizer's wallet, so the return is an action the organizer takes, never a server job.
export const ReturnExpired = ({ account, voucherId }: { account: string; voucherId: string }) => {
  const client = useClient();
  const { sendBatch } = useSend();
  const { locale } = useLocaleContext();
  const { error, pending, run } = useTask();

  const plan = useLedger(async () => {
    const { expiresAtRipple, locked } = await readVoucherTerms(client, voucherId);

    if (!isVoucherExpired(expiresAtRipple)) {
      return { clawbacks: [], expiresAtRipple, locked };
    }

    const [holders, shops] = await Promise.all([
      readVoucherHolders(client, voucherId),
      readIssuedCredentials(client, account, CREDENTIALS.SHOP),
    ]);

    return {
      clawbacks: expiredClawbacks({
        expiresAtRipple,
        holders,
        shops: shops.filter(isRegisteredShop).map(({ Subject }) => Subject),
      }),
      expiresAtRipple,
      locked,
    };
  }, `${account}:${voucherId}`);

  if (plan.status === 'error') {
    return <ErrorText error={plan.error} />;
  }

  if (plan.status !== 'ready' || plan.data.expiresAtRipple === null) {
    return null;
  }

  const { clawbacks, expiresAtRipple, locked } = plan.data;
  const expired = isVoucherExpired(expiresAtRipple);
  const total = clawbacks.reduce((sum, { count }) => sum + count, 0n);

  // Promise.finally, not try/finally: the React Compiler skips a component with `try` and no `catch`.
  const returnAll = () =>
    run(() =>
      sendEach(
        sendBatch,
        expiredReturnTxs({ clawbacks, id: voucherId, issuer: account, locked }),
      ).finally(() => plan.reload()),
    );

  return (
    <div className="flex flex-col gap-2">
      <h3 className="font-semibold">
        <fbt desc="Organizer: heading of the section that takes expired vouchers back to this issuer account">
          Take back expired vouchers
        </fbt>
      </h3>
      <p className="text-sm">
        {expired ? (
          <fbt desc="Organizer: the vouchers expired on this date">
            Expired on{' '}
            <fbt:param name="date">
              {rippleDate(expiresAtRipple).toLocaleDateString(locale)}
            </fbt:param>.
          </fbt>
        ) : (
          <fbt desc="Organizer: the vouchers expire on this date; nothing can be taken back before">
            Valid until{' '}
            <fbt:param name="date">
              {rippleDate(expiresAtRipple).toLocaleDateString(locale)}
            </fbt:param>. Nothing can be taken back before then.
          </fbt>
        )}
      </p>
      {locked ? (
        <span className="badge badge-soft badge-info" role="status">
          <fbt desc="Organizer: the whole voucher issuance is locked on the ledger">Locked</fbt>
        </span>
      ) : null}
      {expired ? (
        <p className="text-xs text-base-content/70">
          <fbt desc="Organizer: what locking expired vouchers does and whose vouchers are taken back">
            Locking stops every holder from paying anyone but this account. Registered shops keep
            their vouchers and can still exchange them for XRP; everyone else&apos;s unspent
            vouchers come back to this account.
          </fbt>
        </p>
      ) : null}
      {expired && clawbacks.length === 0 ? (
        <p className="text-sm text-base-content/70">
          <fbt desc="Organizer: no recipient holds unspent expired vouchers">
            No recipient holds unspent vouchers.
          </fbt>
        </p>
      ) : null}
      {clawbacks.length > 0 ? (
        <ul className="flex flex-col gap-1 text-sm">
          {clawbacks.map(({ count, holder }) => (
            <li className="flex justify-between gap-2" key={holder}>
              <span className="truncate font-mono">{holder}</span>
              <span className="tabular-nums">× {String(count)}</span>
            </li>
          ))}
        </ul>
      ) : null}
      {expired && (!locked || clawbacks.length > 0) ? (
        <Button disabled={pending} onClick={returnAll} size="sm" variant="destructive">
          {locked ? (
            <fbt desc="Organizer: button that takes every unspent expired voucher back to this issuer account">
              Take back <fbt:param name="count">{String(total)}</fbt:param> unspent vouchers
            </fbt>
          ) : clawbacks.length > 0 ? (
            <fbt desc="Organizer: button that locks the expired vouchers and takes the unspent ones back to this issuer account">
              Lock the vouchers and take back <fbt:param name="count">{String(total)}</fbt:param>{' '}
              unspent ones
            </fbt>
          ) : (
            <fbt desc="Organizer: button that locks the expired vouchers when none are left to take back">
              Lock the vouchers
            </fbt>
          )}
        </Button>
      ) : null}
      <ErrorText error={error} />
    </div>
  );
};

/** A recipient or shop whose credential ended keeps the issuer's allowance until the issuer withdraws it here. */
export const WithdrawEndedHolders = ({
  account,
  voucherId,
}: {
  account: string;
  voucherId: string;
}) => {
  const client = useClient();
  const { sendBatch } = useSend();
  const { error, pending, run } = useTask();

  const ended = useLedger(async () => {
    const { requireAuth } = await readVoucherTerms(client, voucherId);

    // Without RequireAuth any account may hold the voucher: there is no allowance to withdraw.
    if (!requireAuth) {
      return null;
    }

    const [holders, recipients, shops] = await Promise.all([
      readVoucherHolders(client, voucherId),
      readIssuedCredentials(client, account, CREDENTIALS.UKETORI),
      readIssuedCredentials(client, account, CREDENTIALS.SHOP),
    ]);

    return endedHolders({ credentials: [...recipients, ...shops], holders, issuer: account });
  }, `${account}:${voucherId}`);

  if (ended.status === 'error') {
    return <ErrorText error={ended.error} />;
  }

  if (ended.status !== 'ready' || ended.data === null) {
    return null;
  }

  const holders = ended.data;

  const withdraw = () =>
    run(() =>
      sendEach(
        sendBatch,
        holders.map(({ holder }) => withdrawHolderTx({ holder, id: voucherId, issuer: account })),
      ).finally(() => ended.reload()),
    );

  return (
    <div className="flex flex-col gap-2">
      <h3 className="font-semibold">
        <fbt desc="Organizer: heading of the voucher holders whose credential ended but who are still allowed">
          Holders whose credential ended
        </fbt>
      </h3>
      <p className="text-xs text-base-content/70">
        <fbt desc="Organizer: what withdrawing a voucher holder's allowance does">
          These accounts can still hold, receive and spend the vouchers, but their recipient or shop
          credential from this account expired, was deleted or was never accepted. Once the
          allowance is withdrawn, they can neither send nor receive the vouchers, not even back to
          this account, and you can still take back what they hold. To undo it, issue the credential
          again and allow the account.
        </fbt>
      </p>
      {holders.length === 0 ? (
        <p className="text-sm text-base-content/70">
          <fbt desc="Organizer: every allowed voucher holder still has a valid credential">
            Every allowed holder still has a valid credential.
          </fbt>
        </p>
      ) : (
        <>
          <ul className="flex flex-col gap-1 text-sm">
            {holders.map(({ count, holder }) => (
              <li className="flex justify-between gap-2" key={holder}>
                <span className="truncate font-mono">{holder}</span>
                <span className="tabular-nums">× {String(count)}</span>
              </li>
            ))}
          </ul>
          <Button disabled={pending} onClick={withdraw} size="sm" variant="destructive">
            <fbt desc="Organizer: button that withdraws the voucher allowance of every listed holder">
              Withdraw <fbt:param name="count">{String(holders.length)}</fbt:param> allowances
            </fbt>
          </Button>
        </>
      )}
      <ErrorText error={error} />
    </div>
  );
};
