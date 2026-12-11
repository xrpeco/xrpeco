import { expect, test, vi } from 'vite-plus/test';
import { ClientError, type RpcClient } from 'xrp-dev/client';
import { decode, hashTransaction, type TxJson } from 'xrp-dev/codec';
import { entropyToSeed, Wallet } from 'xrp-dev/wallet';
import { fakeLedger, type Json, testWallet } from '../../test/fakes.ts';
import { CREDENTIALS, LSF_ACCEPTED } from '../credential.ts';
import { hexUtf8, utf8FromHex } from '../hex.ts';
import { rippleTime } from '../rippleTime.ts';
import { MAX_SWEEP_DELETIONS, sweepVerifier } from '../verifierSweep.ts';

const VERIFIER_SEED = entropyToSeed(new Uint8Array(16).fill(1), 'ed25519');
const VERIFIER = (() => {
  const wallet = Wallet.fromSeed(VERIFIER_SEED);
  const { address } = wallet;

  wallet.destroy();

  return address;
})();

const NOW = new Date('2026-12-07T12:00:00Z');
const TWO_HOURS_AGO = new Date(NOW.getTime() - 2 * 60 * 60 * 1000);
const THIRTY_MINUTES_AGO = new Date(NOW.getTime() - 30 * 60 * 1000);

// SAFETY: each test sets `ledger.current` before calling `sweepVerifier`.
const { ledger } = vi.hoisted(() => ({ ledger: { current: undefined as RpcClient | undefined } }));

vi.mock('../serverClient.ts', () => ({
  historyClient: () => ledger.current,
  serverClient: () => ledger.current,
}));

const credentialObject = ({
  flags = 0,
  issuer = VERIFIER,
  previousTxnId,
  previousTxnLgrSeq = 90,
  subject,
  type = CREDENTIALS.SENBAZURU,
}: {
  flags?: number;
  issuer?: string;
  previousTxnId: string;
  previousTxnLgrSeq?: number;
  subject: string;
  type?: string;
}): Json => ({
  CredentialType: type,
  Flags: flags,
  Issuer: issuer,
  PreviousTxnID: previousTxnId,
  PreviousTxnLgrSeq: previousTxnLgrSeq,
  Subject: subject,
});

const ledgerWith = ({
  didData,
  didUri,
  domain = '',
  objects = [],
  lowReserve = false,
  txDates = {},
}: {
  didData?: string;
  didUri?: string;
  domain?: string;
  lowReserve?: boolean;
  objects?: Array<Json>;
  txDates?: Record<string, Date>;
} = {}) => {
  const submitted: Array<TxJson> = [];
  const seen = new Set<string>();
  let sequence = 50;

  const { client } = fakeLedger({
    account_info: () => ({
      account_data: {
        Balance: '100000000',
        Domain: hexUtf8(domain),
        Flags: 0,
        OwnerCount: 0,
        Sequence: sequence,
      },
      ledger_index: 100,
    }),
    account_objects: () => ({ account_objects: objects, ledger_index: 100 }),
    fee: () => ({ drops: { base_fee: '10', open_ledger_fee: '10' }, ledger_current_index: 100 }),
    ledger_entry: () => {
      if (!didUri) {
        throw new ClientError({ message: 'entryNotFound', reason: 'rippled_error' });
      }

      return {
        node: didData ? { Data: hexUtf8(didData), URI: hexUtf8(didUri) } : { URI: hexUtf8(didUri) },
      };
    },
    ledger: () => ({ ledger_index: 100 }),
    // A DIDSet short of an owner reserve fails its dry run; everything else would succeed.
    simulate: ({ tx_json }) => ({
      applied: false,
      engine_result:
        lowReserve && tx_json?.TransactionType === 'DIDSet'
          ? 'tecINSUFFICIENT_RESERVE'
          : 'tesSUCCESS',
    }),
    submit: ({ tx_blob }) => {
      const blob = String(tx_blob);
      const txHash = hashTransaction(blob);

      if (!seen.has(txHash)) {
        seen.add(txHash);
        submitted.push(decode(blob));
        sequence += 1;
      }

      return { engine_result: 'tesSUCCESS', engine_result_message: '' };
    },
    tx: ({ transaction }) => {
      const hash = String(transaction);
      const date = txDates[hash];

      if (date) {
        return {
          date: rippleTime(date),
          meta: { TransactionResult: 'tesSUCCESS' },
          validated: true,
        };
      }

      return { meta: { TransactionResult: 'tesSUCCESS' }, validated: true };
    },
  });

  ledger.current = client;

  return { submitted };
};

test('deletes only unaccepted, older-than-1h, verifier-issued credentials to other accounts', async () => {
  const staleCrane = testWallet(2).address;
  const staleLegacy = testWallet(3).address;
  const freshCrane = testWallet(4).address;
  const acceptedCrane = testWallet(5).address;
  const otherIssuer = testWallet(6).address;

  const txStaleCrane = 'A'.repeat(64);
  const txStaleLegacy = 'B'.repeat(64);
  const txFreshCrane = 'C'.repeat(64);
  const txAccepted = 'D'.repeat(64);
  const txSelf = 'E'.repeat(64);
  const txOtherIssuer = 'F'.repeat(64);
  const legacyType = hexUtf8('ECO_LEGACY');

  const { submitted } = ledgerWith({
    objects: [
      credentialObject({ previousTxnId: txStaleCrane, subject: staleCrane }),
      credentialObject({ previousTxnId: txStaleLegacy, subject: staleLegacy, type: legacyType }),
      credentialObject({ previousTxnId: txFreshCrane, subject: freshCrane }),
      credentialObject({ flags: LSF_ACCEPTED, previousTxnId: txAccepted, subject: acceptedCrane }),
      credentialObject({ previousTxnId: txSelf, subject: VERIFIER }),
      credentialObject({ issuer: otherIssuer, previousTxnId: txOtherIssuer, subject: VERIFIER }),
    ],
    txDates: {
      [txAccepted]: TWO_HOURS_AGO,
      [txFreshCrane]: THIRTY_MINUTES_AGO,
      [txOtherIssuer]: TWO_HOURS_AGO,
      [txSelf]: TWO_HOURS_AGO,
      [txStaleCrane]: TWO_HOURS_AGO,
      [txStaleLegacy]: TWO_HOURS_AGO,
    },
  });

  const info = vi.spyOn(console, 'info').mockImplementation(() => {});

  try {
    const result = await sweepVerifier(
      { XRPL_NETWORK: 'xrpl:testnet', XRPL_VERIFIER_SEED: VERIFIER_SEED },
      NOW,
    );

    expect(result).toEqual({ deleted: 2 });
    expect(submitted).toHaveLength(2);
    expect(submitted[0]).toMatchObject({
      Account: VERIFIER,
      CredentialType: CREDENTIALS.SENBAZURU,
      Issuer: VERIFIER,
      Subject: staleCrane,
      TransactionType: 'CredentialDelete',
    });
    expect(submitted[1]).toMatchObject({
      Account: VERIFIER,
      CredentialType: legacyType,
      Issuer: VERIFIER,
      Subject: staleLegacy,
      TransactionType: 'CredentialDelete',
    });
    expect(info).toHaveBeenCalledWith('verifier sweep: deleted 2 unaccepted credential(s)');
  } finally {
    info.mockRestore();
  }
});

// The release is the verifier's own statement that a box's pledges were released: the box never has to accept it.
test('never deletes a release credential, however long it stays unaccepted', async () => {
  const releasedBox = testWallet(7).address;
  const staleCrane = testWallet(8).address;
  const txRelease = '1'.repeat(64);
  const txStaleCrane = '2'.repeat(64);

  const { submitted } = ledgerWith({
    objects: [
      credentialObject({
        previousTxnId: txRelease,
        subject: releasedBox,
        type: CREDENTIALS.KAIHO,
      }),
      credentialObject({ previousTxnId: txStaleCrane, subject: staleCrane }),
    ],
    txDates: { [txRelease]: TWO_HOURS_AGO, [txStaleCrane]: TWO_HOURS_AGO },
  });
  const info = vi.spyOn(console, 'info').mockImplementation(() => {});

  try {
    expect(
      await sweepVerifier({ XRPL_NETWORK: 'xrpl:testnet', XRPL_VERIFIER_SEED: VERIFIER_SEED }, NOW),
    ).toEqual({ deleted: 1 });
    expect(submitted).toHaveLength(1);
    expect(submitted[0]).toMatchObject({
      CredentialType: CREDENTIALS.SENBAZURU,
      Subject: staleCrane,
      TransactionType: 'CredentialDelete',
    });
  } finally {
    info.mockRestore();
  }
});

test('caps deletions per run to MAX_SWEEP_DELETIONS', async () => {
  const count = MAX_SWEEP_DELETIONS + 4;
  const objects: Array<Json> = [];
  const txDates: Record<string, Date> = {};

  for (let index = 0; index < count; index++) {
    const hash = index.toString(16).padStart(64, '0');

    objects.push(
      credentialObject({
        previousTxnId: hash,
        subject: testWallet(index + 10).address,
      }),
    );
    txDates[hash] = TWO_HOURS_AGO;
  }

  const { submitted } = ledgerWith({ objects, txDates });
  const info = vi.spyOn(console, 'info').mockImplementation(() => {});

  try {
    const result = await sweepVerifier(
      { XRPL_NETWORK: 'xrpl:testnet', XRPL_VERIFIER_SEED: VERIFIER_SEED },
      NOW,
    );

    expect(result).toEqual({ deleted: MAX_SWEEP_DELETIONS });
    expect(submitted).toHaveLength(MAX_SWEEP_DELETIONS);
    expect(info).toHaveBeenCalledWith(
      `verifier sweep: deleted ${MAX_SWEEP_DELETIONS} unaccepted credential(s)`,
    );
  } finally {
    info.mockRestore();
  }
});

// The verifier's seed lives only with the deployed Worker, so its DID is kept here like its Domain.
test('points the verifier DID at its document on the first configured origin, once', async () => {
  const env = {
    AUTH_ORIGINS: 'https://xrp.eco,https://old.example',
    XRPL_NETWORK: 'xrpl:testnet',
    XRPL_VERIFIER_SEED: VERIFIER_SEED,
  };
  const uri = `https://xrp.eco/did/${VERIFIER}`;
  const info = vi.spyOn(console, 'info').mockImplementation(() => {});

  try {
    const missing = ledgerWith({ domain: 'xrp.eco' });

    await sweepVerifier(env, NOW);
    expect(missing.submitted).toEqual([
      expect.objectContaining({
        Account: VERIFIER,
        Data: expect.stringMatching(/^7A/),
        TransactionType: 'DIDSet',
        URI: hexUtf8(uri),
      }),
    ]);
    expect(missing.submitted[0]).not.toHaveProperty('DIDDocument');

    // The VC key written into Data, as the ledger then holds it.
    const key = utf8FromHex(String(missing.submitted[0]?.Data)) ?? '';

    const otherHost = ledgerWith({
      didData: key,
      didUri: `https://old.example/did/${VERIFIER}`,
      domain: 'xrp.eco',
    });

    await sweepVerifier(env, NOW);
    expect(otherHost.submitted).toEqual([expect.objectContaining({ URI: hexUtf8(uri) })]);

    // A DID set before keys were anchored gets the key on the next run.
    const unanchored = ledgerWith({ didUri: uri, domain: 'xrp.eco' });

    await sweepVerifier(env, NOW);
    expect(unanchored.submitted).toEqual([
      expect.objectContaining({ Data: hexUtf8(key), URI: hexUtf8(uri) }),
    ]);

    const current = ledgerWith({ didData: key, didUri: uri, domain: 'xrp.eco' });

    await sweepVerifier(env, NOW);
    expect(current.submitted).toEqual([]);
  } finally {
    info.mockRestore();
  }
});

test('deletes stale credentials even when the verifier cannot afford its DID yet', async () => {
  const staleCrane = testWallet(9).address;
  const txStaleCrane = '3'.repeat(64);
  const { submitted } = ledgerWith({
    domain: 'xrp.eco',
    lowReserve: true,
    objects: [credentialObject({ previousTxnId: txStaleCrane, subject: staleCrane })],
    txDates: { [txStaleCrane]: TWO_HOURS_AGO },
  });
  const info = vi.spyOn(console, 'info').mockImplementation(() => {});

  try {
    await sweepVerifier(
      {
        AUTH_ORIGINS: 'https://xrp.eco',
        XRPL_NETWORK: 'xrpl:testnet',
        XRPL_VERIFIER_SEED: VERIFIER_SEED,
      },
      NOW,
    );
    expect(submitted[0]).toMatchObject({
      Subject: staleCrane,
      TransactionType: 'CredentialDelete',
    });
  } finally {
    info.mockRestore();
  }
});
