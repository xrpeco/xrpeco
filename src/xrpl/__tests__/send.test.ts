import { afterEach, expect, test, vi } from 'vite-plus/test';
import type { RpcClient } from 'xrp-dev/client';
import { decode, hashTransaction, type TxJson } from 'xrp-dev/codec';
import { fakeLedger, type LedgerParams, testWallet } from '../../test/fakes.ts';
import { readPendingConfirm } from '../confirm.ts';
import { credentialAcceptTx, LSF_ACCEPTED, readMyCredentials } from '../credential.ts';
import { escrowFinishTx } from '../escrow.ts';
import { LedgerRefused, SendCancelled, signAndSubmitAll } from '../send.ts';
import { SENT_EVENT } from '../sent.ts';

const payer = testWallet(1);
const payee = testWallet(2).address;

// The pending dialog is module state: a test that fails before answering must not leave it to the next one.
afterEach(() => readPendingConfirm()?.answer(false));

const payment = (drops: string, extra: TxJson = {}): TxJson => ({
  Account: payer.address,
  Amount: drops,
  Destination: payee,
  TransactionType: 'Payment',
  ...extra,
});

// `simulated` is what the node's `simulate` answers for the first transaction of a batch; `openFee` its open ledger fee.
const ledgerWith = (results: Record<string, string>, simulated = 'tesSUCCESS', openFee = '10') => {
  const submitted: Array<TxJson> = [];
  const byHash = new Map<string, TxJson>();

  const { client } = fakeLedger({
    account_info: () => ({
      account_data: { Balance: '100000000', Flags: 0, OwnerCount: 0, Sequence: 50 },
    }),
    fee: () => ({ drops: { base_fee: '10', open_ledger_fee: openFee }, ledger_current_index: 100 }),
    ledger: () => ({ ledger_index: 100 }),
    simulate: () => ({ applied: false, engine_result: simulated }),
    submit: ({ tx_blob }) => {
      const tx = decode(String(tx_blob));

      submitted.push(tx);
      byHash.set(hashTransaction(String(tx_blob)), tx);

      return { engine_result: 'tesSUCCESS', engine_result_message: '' };
    },
    tx: ({ transaction }) => ({
      meta: {
        TransactionResult: results[String(byHash.get(String(transaction))?.Amount)] ?? 'tesSUCCESS',
      },
      validated: true,
    }),
  });

  return { client, submitted };
};

const sign = async (txs: ReadonlyArray<TxJson>) => txs.map((tx) => payer.sign(tx).tx_blob);

test.each([
  ['10', '525'],
  ['20', '700'],
])(
  'an online EscrowFinish with a 32-byte fulfillment pays the larger of finishFee and 35 open ledger fees (%s → %s)',
  async (openFee, fee) => {
    const { client, submitted } = ledgerWith({}, 'tesSUCCESS', openFee);
    const fulfillment = `A0228020${'07'.repeat(32)}`;
    const condition =
      'A02580204BB06F8E4E3A7715D201D573D0AA423762E55DABD61A2C02278FA56CC6D294E0810120';
    const escrow = { Account: payee, Condition: condition, sequence: 7 };

    await signAndSubmitAll(client, [escrowFinishTx(payer.address, escrow, fulfillment)], {
      confirmMainnet: false,
      sign,
    });

    expect(submitted[0]).toMatchObject({ Fee: fee, TransactionType: 'EscrowFinish' });
  },
);

test('a batch is signed once, takes consecutive Sequences in one ledger window and is handed over before any wait', async () => {
  const { client, submitted } = ledgerWith({});

  await signAndSubmitAll(client, [payment('1'), payment('2'), payment('3', { Fee: '500' })], {
    confirmMainnet: false,
    sign,
  });

  expect(submitted.slice(0, 3)).toMatchObject([
    { Amount: '1', Fee: '10', Sequence: 50 },
    { Amount: '2', Fee: '10', Sequence: 51 },
    { Amount: '3', Fee: '500', Sequence: 52 },
  ]);
  expect(submitted.map((tx) => tx.Amount)).toEqual(['1', '2', '3', '1', '2', '3']);
  expect(submitted.map((tx) => tx.LastLedgerSequence)).toEqual([120, 120, 120, 120, 120, 120]);
});

test('a failed transaction is reported after the rest were waited for, so their results are not hidden', async () => {
  const { client, submitted } = ledgerWith({ '2': 'tecUNFUNDED_PAYMENT' });

  const refused = await signAndSubmitAll(client, [payment('1'), payment('2'), payment('3')], {
    confirmMainnet: false,
    sign,
  }).catch((error: unknown) => error);

  expect(refused).toBeInstanceOf(LedgerRefused);
  // The first failure's code is the message the person reads; every result stays available with its hash.
  expect(refused).toMatchObject({
    message: 'tecUNFUNDED_PAYMENT',
    results: [
      { transaction_result: 'tesSUCCESS' },
      { transaction_result: 'tecUNFUNDED_PAYMENT' },
      { transaction_result: 'tesSUCCESS' },
    ],
  });
  // The third was waited for too (resubmitted), not left unreported.
  expect(submitted.map((tx) => tx.Amount)).toEqual(['1', '2', '3', '1', '2', '3']);
});

test('a later transaction is priced by itself when the first one carries its own fee', async () => {
  const { client, submitted } = ledgerWith({});

  await signAndSubmitAll(client, [payment('1', { Fee: '540' }), payment('2')], {
    confirmMainnet: false,
    sign,
  });

  expect(submitted.slice(0, 2)).toMatchObject([
    { Amount: '1', Fee: '540', Sequence: 50 },
    { Amount: '2', Fee: '10', Sequence: 51 },
  ]);
});

// The dry run knows every reason the ledger would refuse, not only the ones the app names.
test.each([
  ['tecDST_TAG_NEEDED', { problem: 'needs_tag' }],
  ['tecUNFUNDED_PAYMENT', { result: 'tecUNFUNDED_PAYMENT' }],
])(
  'a payment the dry run refuses with %s is stopped before signing',
  async (simulated, refusal) => {
    const { client, submitted } = ledgerWith({}, simulated);
    let signed = false;

    await expect(
      signAndSubmitAll(client, [payment('5000000')], {
        confirmMainnet: false,
        sign: async (txs) => {
          signed = true;

          return sign(txs);
        },
      }),
    ).rejects.toMatchObject(refusal);
    expect(signed).toBe(false);
    expect(submitted).toEqual([]);
  },
);

// What the mainnet dialog lists for one transaction, read before answering "no".
const askedAbout = async (tx: TxJson) => {
  const { client } = ledgerWith({});
  const sending = signAndSubmitAll(client, [tx], { confirmMainnet: true, sign });

  await expect.poll(readPendingConfirm, { interval: 1 }).not.toBeNull();
  const lines = readPendingConfirm()?.lines;
  readPendingConfirm()?.answer(false);
  await expect(sending).rejects.toThrow('Cancelled.');

  return lines;
};

test('the mainnet dialog names the destination and the amount in XRP, MPT or an issued currency', async () => {
  const mpt = '0000012FFD9EE5DA93AC614B4DB94D7E0FCE415CA51BED47';
  const issuer = 'rPPdduC9MRTrXZP1J7MQyEKKEYiFigWZ6Q';
  const rlusd = '524C555344000000000000000000000000000000';

  expect(await askedAbout(payment('1500000'))).toEqual([`Payment → ${payee} 1.5 XRP`]);
  expect(await askedAbout(payment('', { Amount: { mpt_issuance_id: mpt, value: '500' } }))).toEqual(
    [`Payment → ${payee} 500 MPT ${mpt}`],
  );
  expect(
    await askedAbout(payment('', { Amount: { currency: 'USD', issuer, value: '2' } })),
  ).toEqual([`Payment → ${payee} 2 USD`]);
  // Anyone can issue a token named RLUSD, so the dialog shows whose it is.
  expect(
    await askedAbout(payment('', { Amount: { currency: rlusd, issuer, value: '2.5' } })),
  ).toEqual([`Payment → ${payee} 2.5 RLUSD (rPPddu…WZ6Q)`]);
  expect(
    await askedAbout({ Account: payer.address, TicketCount: 5, TransactionType: 'TicketCreate' }),
  ).toEqual(['TicketCreate']);
});

test('on mainnet nothing is signed until the dialog answers, and "no" cancels the send', async () => {
  const { client, submitted } = ledgerWith({});
  let signed = false;

  const sending = signAndSubmitAll(client, [payment('1')], {
    confirmMainnet: true,
    sign: async (txs) => {
      signed = true;

      return sign(txs);
    },
  });

  await expect.poll(readPendingConfirm, { interval: 1 }).not.toBeNull();
  expect(readPendingConfirm()?.lines).toEqual([`Payment → ${payee} 0.000001 XRP`]);
  expect(signed).toBe(false);

  readPendingConfirm()?.answer(false);

  await expect(sending).rejects.toBeInstanceOf(SendCancelled);
  expect(readPendingConfirm()).toBeNull();
  expect(submitted).toEqual([]);
});

test('on mainnet "yes" lets the send go through', async () => {
  const { client, submitted } = ledgerWith({});
  const sending = signAndSubmitAll(client, [payment('1')], { confirmMainnet: true, sign });

  await expect.poll(readPendingConfirm, { interval: 1 }).not.toBeNull();
  readPendingConfirm()?.answer(true);

  await sending;
  expect(submitted.map((tx) => tx.Amount)).toEqual(['1']);
  expect(readPendingConfirm()).toBeNull();
});

const issuer = testWallet(3).address;

// Clio's `tx` says validated as soon as it stored the transaction; every 'validated' read is answered from its ledger
// range, which reaches that ledger only when all of it is written. This node holds the range at 899 for `lag` more
// looks after it answered `tx` with ledger 900.
const laggingNode = (lag: number) => {
  let validated = 899;
  let looks: number | null = null;

  return fakeLedger({
    account_info: () => ({
      account_data: { Balance: '100000000', Flags: 0, OwnerCount: 1, Sequence: 50 },
    }),
    account_objects: () => ({
      account_objects: [
        {
          CredentialType: '4B5943',
          Flags: validated < 900 ? 0 : LSF_ACCEPTED,
          Issuer: issuer,
          LedgerEntryType: 'Credential',
          Subject: payer.address,
        },
      ],
    }),
    fee: () => ({ drops: { base_fee: '10', open_ledger_fee: '10' }, ledger_current_index: 900 }),
    ledger: () => {
      if (looks !== null && looks++ >= lag) {
        validated = 900;
      }

      return { ledger_index: validated };
    },
    simulate: () => ({ applied: false, engine_result: 'tesSUCCESS' }),
    submit: () => ({ engine_result: 'tesSUCCESS', engine_result_message: '' }),
    tx: () => {
      looks ??= 0;

      return { ledger_index: 900, meta: { TransactionResult: 'tesSUCCESS' }, validated: true };
    },
  });
};

const acceptCredential = (client: RpcClient) =>
  signAndSubmitAll(
    client,
    [credentialAcceptTx({ issuer, subject: payer.address, type: '4B5943' })],
    { confirmMainnet: false, sign },
  );

test('a read right after a send sees it, even while the node still reads the ledger before the one that validated it', async () => {
  const { client } = laggingNode(2);

  await acceptCredential(client);

  expect(await readMyCredentials(client, payer.address)).toMatchObject([{ accepted: true }]);
});

test('a node already at the ledger that validated the send costs one look at its validated ledger', async () => {
  const { calls, client } = laggingNode(0);

  await acceptCredential(client);

  expect(calls.slice(calls.lastIndexOf('tx') + 1)).toEqual(['ledger']);
});

test('a node that does not catch up holds the send back only a few seconds, then the send resolves as before', async () => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] });

  try {
    const sending = acceptCredential(laggingNode(Number.POSITIVE_INFINITY).client);

    await vi.advanceTimersByTimeAsync(10_000);

    await expect(sending).resolves.toMatchObject([{ transaction_result: 'tesSUCCESS' }]);
  } finally {
    vi.useRealTimers();
  }
});

test('a node whose ledger read never answers still lets the send resolve once the catch-up budget is spent', async () => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] });

  const { client: node } = laggingNode(0);
  let validated = false;
  // After the send is validated, the node's ledger read hangs and only the caller's signal ends it, as with a real
  // client whose socket went quiet. Earlier ledger reads (the send's own wait) still answer.
  const stalled: RpcClient = {
    request: (async (method: string, params?: LedgerParams, options?: { signal?: AbortSignal }) => {
      if (method === 'ledger' && validated) {
        return new Promise((_, reject) =>
          options?.signal?.addEventListener('abort', () => reject(new Error('aborted'))),
        );
      }

      validated ||= method === 'tx';

      return node.request(method, params, options);
    }) as RpcClient['request'],
  };

  try {
    const sending = acceptCredential(stalled);

    await vi.advanceTimersByTimeAsync(10_000);

    await expect(sending).resolves.toMatchObject([{ transaction_result: 'tesSUCCESS' }]);
  } finally {
    vi.useRealTimers();
  }
});

// /wallet rereads its balance on this event; Node has no window, so the browser's is stood in for.
const listenForSent = () => {
  const target = new EventTarget();
  const heard = vi.fn();
  target.addEventListener(SENT_EVENT, heard);
  vi.stubGlobal('window', target);

  return heard;
};

test('a validated send announces itself even when refused, since a tec result still charged its fee', async () => {
  const heard = listenForSent();
  const { client } = ledgerWith({ '2': 'tecUNFUNDED_PAYMENT' });

  await expect(
    signAndSubmitAll(client, [payment('2')], { confirmMainnet: false, sign }),
  ).rejects.toBeInstanceOf(LedgerRefused);
  expect(heard).toHaveBeenCalledOnce();
  vi.unstubAllGlobals();
});

test('a send that never reached the ledger announces nothing', async () => {
  const heard = listenForSent();
  const { client } = ledgerWith({});
  const sending = signAndSubmitAll(client, [payment('1')], { confirmMainnet: true, sign });

  await expect.poll(readPendingConfirm, { interval: 1 }).not.toBeNull();
  readPendingConfirm()?.answer(false);

  await expect(sending).rejects.toBeInstanceOf(SendCancelled);
  expect(heard).not.toHaveBeenCalled();
  vi.unstubAllGlobals();
});
