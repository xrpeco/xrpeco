import type { Locator, Page } from 'playwright';
import type { Flow, Studio } from './studio.ts';

const RPC = 'https://s.altnet.rippletest.net:51234';
const CLIO = 'https://clio.altnet.rippletest.net:51234';
const TF_PAYCHAN_CLOSE = 0x00_02_00_00;

type ValidatedTx = {
  Account?: string;
  Condition?: string;
  Destination?: string;
  Fee?: string;
  Flags?: number;
  Fulfillment?: string;
  SettleDelay?: number;
  Owner?: string;
  Sequence?: number;
  TicketCount?: number;
  TicketSequence?: number;
  TransactionType?: string;
  meta?: { TransactionResult?: string };
  validated?: boolean;
};

type PayChannelObject = {
  Account?: string;
  Amount?: string;
  Balance?: string;
  Destination?: string;
  Expiration?: number;
  SettleDelay?: number;
};

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

const rpc = async <T>(
  method: string,
  params: Record<string, boolean | number | string>,
  url = RPC,
): Promise<T> => {
  const reply = await fetch(url, {
    body: JSON.stringify({ method, params: [params] }),
    headers: { 'content-type': 'application/json' },
    method: 'POST',
  });
  const body = (await reply.json()) as { result: T };

  return body.result;
};

const validatedTx = async (hash: string): Promise<ValidatedTx> => {
  for (let tries = 0; tries < 40; tries++) {
    for (const url of [RPC, CLIO]) {
      const tx = await rpc<ValidatedTx>('tx', { transaction: hash }, url).catch(() => undefined);

      if (tx?.validated && tx.meta) {
        return tx;
      }
    }

    await sleep(3000);
  }

  throw new Error(`${hash} was not validated`);
};

const paymentChannelOf = async (
  account: string,
  destination: string,
): Promise<PayChannelObject | undefined> => {
  for (let tries = 0; tries < 20; tries++) {
    for (const url of [RPC, CLIO]) {
      const reply = await rpc<{ account_objects?: Array<PayChannelObject> }>(
        'account_objects',
        { account, ledger_index: 'validated', type: 'payment_channel' },
        url,
      ).catch(() => ({ account_objects: [] }));
      const found = reply.account_objects?.find(
        (entry) =>
          entry.Account === account &&
          entry.Destination === destination &&
          typeof entry.Expiration === 'number',
      );

      if (found) {
        return found;
      }
    }

    await sleep(2000);
  }

  return undefined;
};

const cardByHeading = (page: Page, heading: string) =>
  page.locator('.card', { has: page.getByRole('heading', { name: heading }) });

// `QrCode` renders the payload into a data-URL SVG image without exposing raw text in the DOM;
// walking up its React fiber recovers the exact string passed to `<QrCode text={…} />`.
export const qrText = async (img: Locator): Promise<string> => {
  await img.waitFor();
  const text = await img.evaluate((node) => {
    const entry = Object.entries(node).find(([name]) => name.startsWith('__reactFiber'));
    let cursor: unknown = entry?.[1];

    for (let depth = 0; depth < 8 && typeof cursor === 'object' && cursor !== null; depth++) {
      const props = 'memoizedProps' in cursor ? cursor.memoizedProps : undefined;

      if (
        typeof props === 'object' &&
        props !== null &&
        'text' in props &&
        typeof props.text === 'string'
      ) {
        return props.text;
      }

      cursor = 'return' in cursor ? cursor.return : null;
    }

    return null;
  });

  if (!text) {
    throw new Error('could not read text from QR code component');
  }

  return text;
};

// Direct `.fill()` mimics pasting a scanned code (long signed blobs would take ~15 s to type char by char).
const pasteAndRead = async (studio: Studio, scope: Locator | Page, text: string) => {
  const box = scope.getByRole('textbox', { name: 'Paste a code' });
  await box.waitFor();
  await box.scrollIntoViewIfNeeded();
  await box.fill(text);
  await studio.hold(0.5);
  await studio.click(scope.getByRole('button', { exact: true, name: 'Read' }), 1.5);
};

export const flows: Array<Flow> = [
  {
    name: 'offline-pay',
    title:
      'Offline Ticket payment, shop relay, and Ticket return (TicketCreate, Payment, AccountSet)',
    run: async (studio) => {
      await studio.card('Offline payment with Tickets', [
        'A payer reserves 5 Tickets online. The shop shows a QR asking for 2 XRP; the offline payer scans it,',
        'picks the network fee, signs the Payment and shows it. The shop relays it; the payer later returns one unused Ticket.',
      ]);

      const payer = await studio.device('payer');
      const shop = await studio.device('shop');
      const payerAddress = await studio.createWallet(payer);
      const shopAddress = await studio.createWallet(shop);
      // 2 XRP activates the unfunded shop wallet (>= 1 XRP base reserve) and stays under the 20 XRP offline cap.
      await studio.fund(payerAddress);

      await studio.show(payer, '/pay');
      await studio.click(payer.page.getByRole('button', { name: 'Add 5 payments' }), 1);
      const ticketStat = payer.page.locator('.stat', {
        hasText: 'Payments you can make without signal',
      });
      await ticketStat.getByText(/^5$/).waitFor({ timeout: 90_000 });
      await studio.hold(1.5);

      const createHash = await studio.newestTx(payerAddress, 'TicketCreate');
      const createTx = await studio.off(() => validatedTx(createHash));

      if (createTx.TicketCount !== 5) {
        throw new Error(`TicketCreate TicketCount=${createTx.TicketCount}, expected 5`);
      }

      await studio.explorer(payer, createHash, 'reserve 5 offline tickets');

      await studio.card('Shop asks for 2 XRP', [
        'On /receive the shop types the amount it asks for; its QR now carries the address and 2 XRP.',
      ]);
      await studio.show(shop, '/receive');
      await studio.fill(
        shop.page.getByRole('textbox', { name: 'Amount to ask for (optional)' }),
        '2',
      );
      const request = await qrText(shop.page.getByRole('img', { name: 'Your address QR code' }));

      if (!request.includes('amount=2')) {
        throw new Error(`unexpected payment request QR: ${request}`);
      }

      await shop.page.getByRole('img', { name: 'Your address QR code' }).scrollIntoViewIfNeeded();
      await studio.hold(2);

      await studio.card('Payer goes offline and signs', [
        'The payer device goes offline (context.setOffline(true)) and scans the shop’s QR: the 2 XRP fills itself in.',
        'It picks the congested-network fee, signs with Sequence 0 and a TicketSequence, then displays the QR.',
      ]);
      studio.film(payer.page);
      await payer.context.setOffline(true);
      await payer.page.getByText('You can add more once you have signal again.').waitFor();
      await studio.hold(1);

      const payCard = cardByHeading(payer.page, 'Pay without signal');
      await pasteAndRead(studio, payCard, request);
      const amountBox = payCard.getByRole('textbox', { name: 'Amount in XRP' });

      for (let tries = 0; (await amountBox.inputValue()) !== '2'; tries++) {
        if (tries > 50) {
          throw new Error('the scanned request did not fill in 2 XRP');
        }

        await sleep(200);
      }

      const feeSelect = payCard.getByRole('combobox', { name: 'Network fee' });
      await feeSelect.scrollIntoViewIfNeeded();
      await studio.hold(1);
      await feeSelect.selectOption({ index: 1 });
      await studio.hold(1.5);
      await studio.click(payCard.getByRole('button', { name: 'Sign with passkey' }), 1);

      const paymentQr = payer.page.getByRole('img', { name: 'Signed payment QR code' });
      const blob = await qrText(paymentQr);
      await studio.hold(2);

      const paymentHash = await payer.page.evaluate((targetBlob) => {
        const raw = localStorage.getItem('eco:outbox');

        if (!raw) {
          return null;
        }

        const list = JSON.parse(raw) as Array<{ blob?: string; hash?: string }>;

        return list.find((item) => item.blob === targetBlob)?.hash ?? null;
      }, blob);

      if (!paymentHash) {
        throw new Error('signed offline payment was not queued in eco:outbox');
      }

      await studio.card('Shop relays the signed QR online', [
        'The shop pastes the signed QR on /receive while online.',
        'The outbox submits the payer’s pre-signed Payment straight to the testnet ledger.',
      ]);
      await studio.show(shop, '/receive');
      const scanCard = cardByHeading(shop.page, 'Scan a signed payment');
      await pasteAndRead(studio, scanCard, blob);
      await shop.page
        .getByText('Confirmed on the ledger. The payment has arrived.')
        .waitFor({ timeout: 90_000 });
      await studio.hold(2);

      const payTx = await studio.off(() => validatedTx(paymentHash));

      if (
        payTx.TransactionType !== 'Payment' ||
        payTx.Account !== payerAddress ||
        payTx.Destination !== shopAddress ||
        payTx.Sequence !== 0 ||
        typeof payTx.TicketSequence !== 'number'
      ) {
        throw new Error(
          `unexpected offline Payment fields: Sequence=${payTx.Sequence}, TicketSequence=${payTx.TicketSequence}`,
        );
      }

      await studio.explorer(
        shop,
        paymentHash,
        `offline ticket payment (Sequence 0, TicketSequence ${payTx.TicketSequence}, Fee ${payTx.Fee} drops)`,
      );

      await studio.card('Payer returns one unused Ticket', [
        'Back online, the payer gives back one unused Ticket under More options.',
        'AccountSet consumes the Ticket (Sequence 0 + TicketSequence) and frees its 0.2 XRP reserve.',
      ]);
      await payer.context.setOffline(false);
      studio.film(payer.page);
      await studio.click(payer.page.getByRole('button', { name: 'Done, they scanned it' }), 1);
      await studio.click(payer.page.locator('summary', { hasText: 'More options' }), 0.8);

      const giveBack = payer.page.getByRole('button', {
        name: 'Give back one (returns 0.2 XRP)',
      });
      payer.page.once('dialog', (dialog) => {
        void dialog.accept();
      });
      await studio.click(giveBack, 1);
      await ticketStat.getByText(/^3$/).waitFor({ timeout: 90_000 });
      await studio.hold(1.5);

      const cancelHash = await studio.newestTx(payerAddress, 'AccountSet');
      const cancelTx = await studio.off(() => validatedTx(cancelHash));

      if (
        cancelTx.TransactionType !== 'AccountSet' ||
        cancelTx.Account !== payerAddress ||
        cancelTx.Sequence !== 0 ||
        typeof cancelTx.TicketSequence !== 'number'
      ) {
        throw new Error(
          `unexpected ticket-return AccountSet fields: Sequence=${cancelTx.Sequence}, TicketSequence=${cancelTx.TicketSequence}`,
        );
      }

      await studio.explorer(
        payer,
        cancelHash,
        `return one unused ticket (AccountSet, TicketSequence ${cancelTx.TicketSequence})`,
      );
    },
  },
  {
    name: 'channel',
    title:
      'Prepaid payment channel, offline claim, shop settle, and close request (PaymentChannelCreate, PaymentChannelClaim)',
    run: async (studio) => {
      await studio.card('Prepaid payment channel', [
        'A payer locks 30 XRP in a Payment Channel to a shop, picks a 7-day settle delay for a long blackout, and signs a 25 XRP claim QR offline.',
        'The shop settles on /receive, then the payer sends tfClose (which schedules close after the 7-day SettleDelay).',
      ]);

      const payer = await studio.device('payer');
      const shop = await studio.device('shop');
      const payerAddress = await studio.createWallet(payer);
      const shopAddress = await studio.createWallet(shop);
      await Promise.all([studio.fund(payerAddress), studio.fund(shopAddress)]);

      await studio.show(payer, '/pay');
      const channelCard = cardByHeading(payer.page, 'Prepaid channel for larger offline payments');
      await studio.click(
        channelCard.locator('summary', { hasText: 'Open a prepaid channel (while online)' }),
        0.8,
      );
      await studio.fill(
        channelCard.getByRole('textbox', { name: 'Partner address (r…)' }),
        shopAddress,
      );
      await studio.fill(channelCard.getByRole('textbox', { name: 'XRP to lock in channel' }), '30');
      const settleDelay = channelCard.getByRole('combobox', { name: 'Settle delay' });
      await settleDelay.scrollIntoViewIfNeeded();
      await studio.hold(0.8);
      await settleDelay.selectOption({ label: '7 days (long blackout expected)' });
      await studio.hold(1.5);
      await studio.click(channelCard.getByRole('button', { name: 'Open channel' }), 1);

      const channelRow = channelCard.locator('li', { hasText: shopAddress });
      await channelRow.waitFor({ timeout: 90_000 });
      await studio.hold(1.5);

      const createHash = await studio.newestTx(payerAddress, 'PaymentChannelCreate');
      const createTx = await studio.off(() => validatedTx(createHash));

      if (
        createTx.TransactionType !== 'PaymentChannelCreate' ||
        createTx.Account !== payerAddress ||
        createTx.Destination !== shopAddress ||
        createTx.SettleDelay !== 7 * 86_400
      ) {
        throw new Error(`unexpected PaymentChannelCreate: ${JSON.stringify(createTx)}`);
      }

      await studio.explorer(
        payer,
        createHash,
        'open prepaid payment channel (30 XRP, 7-day SettleDelay)',
      );

      await studio.card('Payer signs an offline claim QR', [
        'The payer goes offline and signs a 25 XRP claim with the channel-only Ed25519 key.',
        'This exceeds the 20 XRP Ticket cap; no double spend as long as the shop redeems before the channel closes.',
      ]);
      studio.film(payer.page);
      await payer.context.setOffline(true);
      await studio.fill(channelRow.getByRole('textbox', { name: 'Add to claim (XRP)' }), '25');
      await studio.click(channelRow.getByRole('button', { name: 'Sign claim QR' }), 1);

      const claimQrImg = payer.page.getByRole('img', {
        name: 'Signed payment channel claim QR code',
      });
      const claimQr = await qrText(claimQrImg);

      if (!claimQr.startsWith('eco:claim:')) {
        throw new Error(`unexpected claim QR payload: ${claimQr.slice(0, 32)}`);
      }

      await studio.hold(2);

      await studio.card('Shop verifies and settles on ledger', [
        'Online on /receive, the shop caches the incoming channel, reads the claim QR, and settles it.',
        'PaymentChannelClaim moves 25 XRP from the channel to the shop.',
      ]);
      await studio.show(shop, '/receive');
      await shop.page.getByText(/1 incoming channel\(s\) cached/).waitFor({ timeout: 90_000 });
      const scanCard = cardByHeading(shop.page, 'Scan a signed payment');
      await pasteAndRead(studio, scanCard, claimQr);

      const settleButton = shop.page.getByRole('button', { name: 'Settle on ledger' });
      await studio.click(settleButton, 1);
      await settleButton.waitFor({ state: 'detached', timeout: 90_000 });
      await studio.hold(1.5);

      const settleHash = await studio.newestTx(shopAddress, 'PaymentChannelClaim');
      const settleTx = await studio.off(() => validatedTx(settleHash));

      if (settleTx.TransactionType !== 'PaymentChannelClaim' || settleTx.Account !== shopAddress) {
        throw new Error(`unexpected shop PaymentChannelClaim: ${JSON.stringify(settleTx)}`);
      }

      await studio.explorer(shop, settleHash, 'shop settles 25 XRP payment channel claim');

      await studio.card('Payer requests channel close (tfClose)', [
        'Back online, the payer sends PaymentChannelClaim with tfClose (0x00020000).',
        'Because SettleDelay is 7 days, the ledger only schedules Expiration 7 days out; unused 5 XRP returns on a second close after that delay.',
      ]);
      await payer.context.setOffline(false);
      await studio.show(payer, '/pay');
      const refreshedCard = cardByHeading(
        payer.page,
        'Prepaid channel for larger offline payments',
      );
      await refreshedCard.getByText('5 / 30 XRP').waitFor({ timeout: 90_000 });
      await studio.click(refreshedCard.getByRole('button', { name: 'Close / reclaim' }), 1);
      await studio.click(payer.page.getByRole('button', { name: 'Close the channel' }), 1);
      await refreshedCard.getByText(/^Closing after /).waitFor({ timeout: 90_000 });
      await studio.hold(2);

      const closeHash = await studio.newestTx(payerAddress, 'PaymentChannelClaim');
      const [closeTx, channelObj] = await studio.off(() =>
        Promise.all([validatedTx(closeHash), paymentChannelOf(payerAddress, shopAddress)]),
      );

      if (
        closeTx.TransactionType !== 'PaymentChannelClaim' ||
        closeTx.Account !== payerAddress ||
        ((closeTx.Flags ?? 0) & TF_PAYCHAN_CLOSE) === 0
      ) {
        throw new Error(`unexpected tfClose PaymentChannelClaim: Flags=${closeTx.Flags}`);
      }

      if (!channelObj || typeof channelObj.Expiration !== 'number') {
        throw new Error(
          'expected open payment channel with Expiration scheduled after SettleDelay',
        );
      }

      await studio.explorer(
        payer,
        closeHash,
        'payer requests channel close (tfClose sets Expiration after 7-day SettleDelay)',
      );
    },
  },
  {
    name: 'proxy-voucher',
    title: 'Paper voucher creation and shop redemption (EscrowCreate, EscrowFinish)',
    run: async (studio) => {
      await studio.card('Paper voucher', [
        'On /proxy, a sender locks 5 XRP in a crypto-conditioned Escrow for one shop and shows a paper voucher QR to print.',
        'Only that shop can redeem the Escrow with the fulfillment code printed on the voucher.',
      ]);

      const sender = await studio.device('sender');
      const shop = await studio.device('shop');
      const senderAddress = await studio.createWallet(sender);
      const shopAddress = await studio.createWallet(shop);
      await Promise.all([studio.fund(senderAddress), studio.fund(shopAddress)]);

      await studio.show(sender, '/proxy');
      const createCard = cardByHeading(sender.page, 'Pay a shop for them (paper voucher)');
      await studio.fill(createCard.getByRole('textbox', { name: 'Shop address' }), shopAddress);
      await studio.fill(createCard.getByRole('textbox', { name: 'Their name' }), 'Taro Yamada');
      await studio.fill(createCard.getByRole('textbox', { name: 'Amount' }), '5');
      await studio.click(
        createCard.getByRole('button', { name: 'Lock XRP and make the voucher' }),
        1,
      );

      const voucherQr = createCard.getByRole('img', { name: 'Paper voucher QR code' });
      const voucherCode = await qrText(voucherQr);
      // The paper voucher is drawn below the form, out of a 720 px view.
      await voucherQr.evaluate((node) => node.scrollIntoView({ block: 'center' }));
      await studio.hold(3);

      const createHash = await studio.off(() => studio.newestTx(senderAddress, 'EscrowCreate'));
      const createTx = await studio.off(() => validatedTx(createHash));

      if (
        createTx.TransactionType !== 'EscrowCreate' ||
        createTx.Account !== senderAddress ||
        createTx.Destination !== shopAddress ||
        typeof createTx.Condition !== 'string'
      ) {
        throw new Error(`unexpected voucher EscrowCreate: ${JSON.stringify(createTx)}`);
      }

      await studio.explorer(sender, createHash, 'lock 5 XRP in paper voucher escrow');

      await studio.card('Shop checks and redeems the voucher', [
        'On /proxy, the shop pastes the voucher code, checks the open escrow on the ledger, and redeems it.',
        'EscrowFinish submits the fulfillment and releases 5 XRP to the shop.',
      ]);
      await studio.show(shop, '/proxy');
      const redeemCard = cardByHeading(shop.page, 'Shops: redeem a paper voucher');
      const codeInput = redeemCard.getByRole('textbox', { name: 'Voucher code' });
      await codeInput.waitFor();
      await codeInput.scrollIntoViewIfNeeded();
      await codeInput.fill(voucherCode);
      await studio.hold(0.5);
      await studio.click(redeemCard.getByRole('button', { exact: true, name: 'Check' }), 1);

      const receiveButton = redeemCard.getByRole('button', { name: 'Receive the payment' });
      await receiveButton.waitFor({ timeout: 90_000 });
      await studio.hold(1);
      await studio.click(receiveButton, 1);

      const receiptLink = redeemCard.getByRole('link', { name: 'Received. View on the ledger' });
      await receiptLink.waitFor({ timeout: 90_000 });
      await studio.hold(2);

      const finishHash =
        (await receiptLink.getAttribute('href'))?.split('/').pop() ??
        (await studio.newestTx(shopAddress, 'EscrowFinish'));
      const finishTx = await studio.off(() => validatedTx(finishHash));

      if (
        finishTx.TransactionType !== 'EscrowFinish' ||
        finishTx.Account !== shopAddress ||
        finishTx.Owner !== senderAddress ||
        typeof finishTx.Fulfillment !== 'string'
      ) {
        throw new Error(`unexpected voucher EscrowFinish: ${JSON.stringify(finishTx)}`);
      }

      await studio.explorer(shop, finishHash, 'shop redeems paper voucher escrow');

      await studio.card('The same paper comes back', [
        'The code on the paper is plain text, so it can be checked again after the shop was paid.',
        'The shop finds its own EscrowFinish in its history and is told to hand over the goods.',
      ]);
      studio.film(shop.page);
      const paidEarlier = redeemCard.getByText(
        'This voucher was already paid to this shop. Hand over the goods.',
      );
      await studio.click(redeemCard.getByRole('button', { exact: true, name: 'Check' }), 1);

      for (let tries = 0; !(await paidEarlier.isVisible()); tries++) {
        if (tries > 5) {
          throw new Error('a second check of the redeemed voucher did not say it was paid');
        }

        await studio.off(() => sleep(3000));
        await studio.click(redeemCard.getByRole('button', { exact: true, name: 'Check' }), 1);
      }

      await studio.hold(2.5);
    },
  },
];
