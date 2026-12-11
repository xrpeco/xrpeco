import { fbs } from 'fbtee';
import { useRef, useState } from 'react';
import cx from '../../lib/cx.tsx';
import { printOnly } from '../../lib/print.ts';
import { useStored } from '../../lib/storage.ts';
import useTask from '../../lib/useTask.ts';
import { Button } from '../../ui/Button.tsx';
import Card from '../../ui/Card.tsx';
import ErrorText from '../../ui/ErrorText.tsx';
import Input, { NO_ZOOM } from '../../ui/Input.tsx';
import QrCode from '../../ui/QrCode.tsx';
import QrScanner from '../../ui/QrScanner.tsx';
import XrpInput from '../../ui/XrpInput.tsx';
import { OWNER_RESERVE_DROPS } from '../../xrpl/account.ts';
import { conditionOfFulfillment } from '../../xrpl/condition.ts';
import { newCondition } from '../../xrpl/condition.ts';
import {
  cancelDate,
  escrowFinishTx,
  formatEscrowAmount,
  readEscrows,
  type Escrow,
} from '../../xrpl/escrow.ts';
import { MAX_PAGES } from '../../xrpl/ledger.ts';
import { explorerTx, formatXrp, parseXrp, useNetwork } from '../../xrpl/network.ts';
import { parseXrplAddress } from '../../xrpl/schemas.ts';
import { useSend } from '../../xrpl/send.ts';
import { PROXY_NAME_MAX } from '../anpi.ts';
import {
  encodeVoucher,
  parseVoucher,
  removeVoucher,
  saveVoucher,
  savedVouchersAtom,
  VOUCHER_DAYS,
  voucherCreateTx,
  voucherPaidTo,
  type SavedVoucher,
} from '../voucher.ts';

export const VoucherPaper = ({ voucher }: { voucher: SavedVoucher }) => {
  const code = parseVoucher(voucher.code);
  const paper = useRef<HTMLDivElement | null>(null);

  return (
    <div className="card border-base-300 bg-base-100 card-sm card-border" ref={paper}>
      <div className="card-body items-center text-center">
        <span className="text-xs font-semibold text-base-content/70">
          <fbt desc="Proxy: voucher title">xrpeco paper voucher</fbt>
        </span>
        <span className="text-lg font-semibold">{code?.n}</span>
        <span className="text-2xl font-semibold">{formatXrp(BigInt(voucher.drops))} XRP</span>
        <div className="w-48">
          <QrCode
            brand
            label={fbs('Paper voucher QR code', 'Proxy: voucher QR alt')}
            text={voucher.code}
          />
        </div>
        <p className="text-xs text-base-content/70">
          <fbt desc="Proxy: paper voucher, label above the text code a shop can paste if its camera fails">
            No camera? The shop can paste this code:
          </fbt>
        </p>
        <code className="w-full rounded-box bg-base-200 p-2 font-mono text-[10px] leading-tight break-all select-all">
          {voucher.code}
        </code>
        <span className="font-mono text-xs break-all">{voucher.shop}</span>
        {voucher.expiresAt ? (
          <span className="text-xs text-base-content/70">
            <fbt desc="Proxy: paper voucher expiry date">
              Valid until{' '}
              <fbt:param name="date">{new Date(voucher.expiresAt).toLocaleDateString()}</fbt:param>
            </fbt>
          </span>
        ) : null}
        <p className="text-xs text-base-content/70">
          <fbt desc="Proxy: voucher warning">
            Only the shop above can redeem this, once. Whoever holds the paper can use it, so keep
            it like cash.
          </fbt>
        </p>
        <div className="flex flex-wrap justify-center gap-2 print:hidden">
          <Button
            onClick={() => {
              if (paper.current) {
                printOnly(paper.current);
              }
            }}
            size="sm"
            variant="outline"
          >
            <fbt desc="Proxy: print voucher">Print</fbt>
          </Button>
          <Button onClick={() => removeVoucher(voucher.code)} size="sm" variant="ghost">
            <fbt desc="Proxy: remove saved paper voucher from this device">Remove</fbt>
          </Button>
        </div>
      </div>
    </div>
  );
};

export const VoucherCreate = ({ address }: { address: string }) => {
  const { send } = useSend();
  const { error, pending, run } = useTask();
  const [shop, setShop] = useState('');
  const [amount, setAmount] = useState('');
  const [name, setName] = useState('');
  const [days, setDays] = useState<number>(30);
  const [scanning, setScanning] = useState(false);
  const vouchers = useStored(savedVouchersAtom);

  return (
    <Card title={<fbt desc="Proxy: voucher heading">Pay a shop for them (paper voucher)</fbt>}>
      <p className="text-sm text-base-content/70">
        <fbt desc="Proxy: voucher explanation">
          Your XRP is held in an escrow that only the chosen shop can open, and only with the
          printed code. Unused, it comes back to you from the wallet page after the days you pick.
          While it waits, the escrow also keeps{' '}
          <fbt:param name="reserve">{formatXrp(OWNER_RESERVE_DROPS)}</fbt:param> XRP of your balance
          aside, freed when it is redeemed or returned.
        </fbt>
      </p>
      <fieldset className="fieldset">
        <legend className="fieldset-legend">
          {fbs('Shop address', 'Proxy: shop address label')}
        </legend>
        <div className="join w-full">
          <Input
            aria-label={fbs('Shop address', 'Proxy: shop address label')}
            autoCapitalize="off"
            autoCorrect="off"
            className="join-item font-mono"
            onChange={(e) => setShop(e.target.value.trim())}
            placeholder="r…"
            spellCheck={false}
            value={shop}
          />
          <button
            aria-expanded={scanning}
            className="btn join-item"
            onClick={() => setScanning(!scanning)}
            type="button"
          >
            <fbt desc="Proxy: scan shop address">Scan</fbt>
          </button>
        </div>
        {scanning ? (
          <QrScanner
            onScan={(text) => {
              setShop(text.trim());
              setScanning(false);
            }}
          />
        ) : null}
      </fieldset>
      <form
        className="contents"
        onSubmit={(event) => {
          event.preventDefault();
          run(async () => {
            const drops = parseXrp(amount);
            const parsedShop = parseXrplAddress(shop);

            if (!parsedShop || parsedShop.address === address || drops === null) {
              throw new Error(
                fbs('Check the shop address and the amount.', 'Proxy: voucher input error'),
              );
            }

            const { condition, fulfillment } = newCondition();
            const createdAt = new Date();
            await send(
              voucherCreateTx({
                account: address,
                condition,
                days,
                destination: parsedShop.address,
                destinationTag: parsedShop.tag ?? undefined,
                drops,
                now: createdAt,
              }),
            );

            const voucher = {
              code: encodeVoucher({ f: fulfillment, n: name.trim(), o: address }),
              createdAt: createdAt.getTime(),
              drops: String(drops),
              expiresAt: createdAt.getTime() + days * 86_400_000,
              shop: parsedShop.address,
            };

            saveVoucher(voucher);
            // The XRP is locked now: a second press on the same fields would lock the same amount again.
            setShop('');
            setAmount('');
            setName('');
          });
        }}
      >
        <fieldset className="fieldset">
          <legend className="fieldset-legend">
            {fbs('Their name', 'Proxy: voucher name label')}
          </legend>
          <Input
            aria-label={fbs('Their name', 'Proxy: voucher name label')}
            maxLength={PROXY_NAME_MAX}
            onChange={(e) => setName(e.target.value)}
            placeholder={fbs('Name printed on the voucher', 'Proxy: voucher name placeholder')}
            value={name}
          />
        </fieldset>
        <fieldset className="fieldset">
          <legend className="fieldset-legend">
            {fbs('Amount', 'Proxy: voucher amount label')}
          </legend>
          <XrpInput
            label={fbs('Amount', 'Proxy: voucher amount label')}
            onChange={setAmount}
            value={amount}
          />
        </fieldset>
        <fieldset className="fieldset">
          <legend className="fieldset-legend">
            {fbs('Valid for', 'Proxy: voucher validity label')}
          </legend>
          <select
            aria-label={fbs('Valid for', 'Proxy: voucher validity label')}
            className={cx('select w-full', NO_ZOOM)}
            onChange={(e) => setDays(Number(e.target.value))}
            value={days}
          >
            {VOUCHER_DAYS.map((value) => (
              <option key={value} value={value}>
                {fbs([fbs.param('days', value), ' days'], 'Proxy: voucher validity option')}
              </option>
            ))}
          </select>
        </fieldset>
        <Button disabled={pending || !name.trim()} type="submit">
          <fbt desc="Proxy: create voucher button">Lock XRP and make the voucher</fbt>
        </Button>
      </form>
      <ErrorText error={error} />
      {vouchers.map((voucher) => (
        <VoucherPaper key={voucher.code} voucher={voucher} />
      ))}
    </Card>
  );
};

export const VoucherRedeem = ({ address }: { address: string }) => {
  const preset = useNetwork();
  const { client, send } = useSend();
  const { error, pending, run } = useTask();

  const [found, setFound] = useState<{ escrow: Escrow; fulfillment: string; name: string } | null>(
    null,
  );

  const [hash, setHash] = useState<string | null>(null);
  // The paper's code is in plain text: someone may have finished the escrow to this shop before the holder came.
  const [paidEarlier, setPaidEarlier] = useState<string | null>(null);
  const [pasted, setPasted] = useState('');

  const read = (text: string) =>
    run(async () => {
      setFound(null);
      setHash(null);
      setPaidEarlier(null);
      const code = parseVoucher(text);

      if (!code) {
        throw new Error(fbs('This is not an xrpeco paper voucher.', 'Proxy: not a voucher'));
      }

      const condition = conditionOfFulfillment(code.f);
      const [escrow] = await readEscrows(client, code.o, (entry) => entry.Condition === condition);

      if (!escrow) {
        // The EscrowFinish also changes the owner's account, whose history is usually far shorter than a busy shop's.
        let paid: string | null = null;
        let marker: unknown;

        for (let page = 0; page < MAX_PAGES && !paid; page++) {
          const result = await client.request<{ marker?: unknown; transactions: Array<unknown> }>(
            'account_tx',
            { account: code.o, api_version: 2, limit: 200, marker },
          );
          paid = voucherPaidTo(result.transactions, code, address);
          marker = result.marker;

          if (marker === undefined) {
            break;
          }
        }

        if (paid) {
          setPaidEarlier(paid);

          return;
        }

        throw new Error(
          marker === undefined
            ? fbs('This voucher was already used or taken back.', 'Proxy: voucher spent')
            : fbs(
                'This voucher is no longer open, and its giver’s history is too long to check whether it was paid to this shop. Look up the shop’s recent payments in an explorer.',
                'Proxy: voucher escrow gone and the owner history was only partly read',
              ),
        );
      }

      if (escrow.Destination !== address) {
        throw new Error(
          fbs('This voucher is for another shop.', 'Proxy: voucher for another shop'),
        );
      }

      const expires = cancelDate(escrow);

      if (expires && expires.getTime() <= Date.now()) {
        throw new Error(fbs('This voucher has expired.', 'Proxy: voucher expired'));
      }

      setFound({ escrow, fulfillment: code.f, name: code.n });
    });

  return (
    <Card title={<fbt desc="Proxy: redeem heading">Shops: redeem a paper voucher</fbt>}>
      <QrScanner onScan={read} />
      <form
        className="join w-full"
        onSubmit={(event) => {
          event.preventDefault();
          read(pasted);
        }}
      >
        <Input
          aria-label={fbs('Voucher code', 'Proxy: pasted voucher label')}
          className="join-item font-mono"
          onChange={(e) => setPasted(e.target.value)}
          placeholder={fbs('Or paste the code', 'Proxy: pasted voucher placeholder')}
          value={pasted}
        />
        <button className="btn join-item" disabled={pending} type="submit">
          <fbt desc="Proxy: check voucher button">Check</fbt>
        </button>
      </form>
      <ErrorText error={error} />
      {found && !hash ? (
        <div className="alert flex flex-col items-start alert-soft alert-info" role="status">
          <span className="font-semibold">{found.name}</span>
          <span className="text-2xl font-semibold">
            {formatEscrowAmount(found.escrow.Amount, formatXrp)}
          </span>
          <Button
            disabled={pending}
            onClick={() =>
              run(async () => {
                const result = await send(escrowFinishTx(address, found.escrow, found.fulfillment));
                setHash(result.hash);
              })
            }
          >
            <fbt desc="Proxy: redeem button">Receive the payment</fbt>
          </Button>
        </div>
      ) : null}
      {hash ? (
        <a className="link" href={explorerTx(preset, hash)} rel="noreferrer" target="_blank">
          <fbt desc="Proxy: redeemed link">Received. View on the ledger</fbt>
        </a>
      ) : null}
      {paidEarlier ? (
        <div className="alert flex flex-col items-start alert-soft alert-success" role="status">
          <span>
            <fbt desc="Proxy: voucher was already redeemed to this shop by someone else">
              This voucher was already paid to this shop. Hand over the goods.
            </fbt>
          </span>
          <a
            className="link"
            href={explorerTx(preset, paidEarlier)}
            rel="noreferrer"
            target="_blank"
          >
            <fbt desc="Proxy: link to the earlier redemption">View the payment on the ledger</fbt>
          </a>
        </div>
      ) : null}
    </Card>
  );
};

// Prepared online, signed with no signal: the Ticket and the credential are read while there is signal, so signing
// needs only the key on this device. The QR is an EscrowFinish anyone can relay on /receive.
