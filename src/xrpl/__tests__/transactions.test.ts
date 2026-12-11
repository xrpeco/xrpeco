import { expect, test } from 'vite-plus/test';
import { decode, encode, type TxJson } from 'xrp-dev/codec';
import { RELIEF_SCENARIO } from '../../demo/scenario.ts';
import {
  buildClaimTx,
  buildDisbursementEscrows,
  buildEligibilityCredentialTx,
  buildReclaimTx,
  evaluateEligibility,
  findHousehold,
  findZone,
  type LedgerGrant,
} from '../../relief/engine.ts';
import { conditionOf } from '../condition.ts';
import { refundPaymentTx, revokeCredentialTx } from '../control.ts';
import {
  CREDENTIALS,
  credentialAcceptTx,
  credentialCreateTx,
  preauthorizeCredentialTx,
  requireDepositAuthTx,
} from '../credential.ts';
import { delegatedPaymentTx, delegateSetTx, PAYMENT_PERMISSION } from '../delegate.ts';
import { boxDidDocument, didSetTx } from '../did.ts';
import { accountSetDomainTx } from '../domain.ts';
import { escrowCancelTx, escrowCreateTx, escrowFinishTx, rlusdAmount } from '../escrow.ts';
import { hankoStampUri, mintHankoStampTx, modifyHankoStampTx } from '../hankoNft.ts';
import { buildOfflinePayment, ticketCreateTx } from '../offline.ts';
import {
  allowHolderTx,
  authorizeVoucherTx,
  clawbackVoucherTx,
  issueVoucherTx,
  lockVoucherTx,
  redemptionBatchTx,
  sendVoucherTx,
  unauthorizeVoucherTx,
  voucherProgramLink,
  voucherProgramMetadata,
  withdrawHolderTx,
} from '../voucher.ts';

const issuer = 'rPT1Sjq2YGrBMTttX4GZHjKu9dyfzbpAYe';
const holder = 'rHsMGQEkVNJmpGWs8XUBoTBiAAbwxZN5v3';
const issuanceId = '00'.repeat(24);
const tokenId = '0010000000000000000000000000000000000000000000000000000000000001';

const nftUri = hankoStampUri('https://xrp.eco', holder, 'amakusa-meals', {
  arrived: { count: 2, drops: 12_000_000n, micro: 5_000_000n },
  held: { count: 0, drops: 0n, micro: 0n },
  released: { count: 0, drops: 0n, micro: 0n },
  reported: false,
  returned: { count: 0, drops: 0n, micro: 0n },
});

const { condition, fulfillment } = conditionOf(new Uint8Array(32));

const escrow = {
  Account: holder,
  Amount: '1000000',
  Condition: condition,
  Destination: issuer,
  PreviousTxnID: 'A'.repeat(64),
  sequence: 42,
};

const now = new Date('2026-11-21T00:00:00Z');
const household = findHousehold('hh-sato')!;
const eligibility = evaluateEligibility(household, findZone(household.zoneId)!);
const [grant] = buildDisbursementEscrows({ now, result: eligibility });

const ledgerGrant: LedgerGrant = {
  lockedRlusd: grant!.lockedRlusd,
  cancelAfterUnix: Number(grant!.createTx.CancelAfter) + 946_684_800,
  condition: String(grant!.createTx.Condition),
  createHash: 'B'.repeat(64),
  createdAtUnix: now.getTime() / 1000,
  donorId: grant!.donorId,
  donorTitle: '',
  householdId: household.id,
  householdName: household.name,
  id: 'C'.repeat(64),
  memo: null,
  owner: String(grant!.createTx.Account),
  sequence: 7,
  settleHash: null,
  status: 'escrowed',
  useRestriction: '',
  zoneName: '',
};

// Each builder's output must survive the binary codec unchanged, or the ledger would sign something else.
test.each<[string, TxJson]>([
  ['AccountSet (Domain)', accountSetDomainTx(issuer, 'xrp.eco')],
  ['DIDSet', didSetTx(issuer, { document: boxDidDocument(1, issuer, 'https://xrp.eco/c/abc') })],
  ['DelegateSet', delegateSetTx(issuer, holder, [PAYMENT_PERMISSION])],
  [
    'delegated Payment',
    delegatedPaymentTx({
      account: issuer,
      delegate: holder,
      destination: holder,
      drops: 1_000_000n,
    }),
  ],
  [
    'EscrowCreate',
    escrowCreateTx({ account: holder, condition, destination: issuer, drops: 1n, now }),
  ],
  ['EscrowFinish', escrowFinishTx(issuer, escrow, fulfillment)],
  ['EscrowCancel', escrowCancelTx(holder, escrow)],
  ['TicketCreate', ticketCreateTx(holder)],
  [
    'offline Payment',
    buildOfflinePayment({ account: holder, destination: issuer, drops: 1n, ticket: 7 }),
  ],
  [
    'offline Payment (DestinationTag)',
    buildOfflinePayment({
      account: holder,
      destination: issuer,
      destinationTag: 12_345,
      drops: 1n,
      ticket: 7,
    }),
  ],
  [
    'MPTokenIssuanceCreate',
    issueVoucherTx({
      count: 500n,
      fundingDrops: 500_000_000n,
      issuer,
      metadata: voucherProgramMetadata({
        box: 'c1',
        expiresAtRipple: 900_000_000,
        faceDrops: 1_000_000n,
        link: voucherProgramLink('xrp.eco', issuer),
        title: '能登 避難所支援',
      }),
    }),
  ],
  ['MPTokenAuthorize', authorizeVoucherTx(holder, issuanceId)],
  ['MPTokenAuthorize (unauthorize)', unauthorizeVoucherTx(holder, issuanceId)],
  [
    'MPTokenAuthorize (issuer allows a holder)',
    allowHolderTx({
      credentials: [
        {
          accepted: true,
          CredentialType: CREDENTIALS.UKETORI,
          expired: false,
          Issuer: issuer,
          Subject: holder,
        },
      ],
      holder,
      id: issuanceId,
      issuer,
    }),
  ],
  ['MPTokenIssuanceSet (lock the issuance)', lockVoucherTx({ id: issuanceId, issuer })],
  [
    'MPTokenAuthorize (issuer withdraws a holder)',
    withdrawHolderTx({ holder, id: issuanceId, issuer }),
  ],
  [
    'Batch (voucher redemption)',
    redemptionBatchTx({
      baseFee: 10n,
      count: 3n,
      faceDrops: 1_000_000n,
      id: issuanceId,
      issuer,
      issuerSequence: 40,
      lastLedgerSequence: 100,
      shop: holder,
      shopSequence: 7,
    }),
  ],
  ['MPT Payment', sendVoucherTx({ count: 500n, from: issuer, id: issuanceId, to: holder })],
  ['MPT Clawback', clawbackVoucherTx({ count: 50n, holder, id: issuanceId, issuer })],
  [
    'CredentialCreate',
    credentialCreateTx({ issuer, kind: 'RISAI', link: 'https://xrp.eco/c/c1', subject: holder }),
  ],
  ['CredentialAccept', credentialAcceptTx({ issuer, subject: holder, type: CREDENTIALS.RISAI })],
  ['NFTokenMint (DynamicNFT)', mintHankoStampTx({ account: holder, uri: nftUri })],
  ['NFTokenModify (DynamicNFT)', modifyHankoStampTx({ account: holder, tokenId, uri: nftUri })],
  [
    'refund Payment',
    refundPaymentTx({
      account: holder,
      amount: rlusdAmount(100, issuer),
      destination: issuer,
      originalTxHash: 'A'.repeat(64),
      reason: '重複受給の返還',
    }),
  ],
  [
    'CredentialDelete',
    revokeCredentialTx({ credentialTypeHex: CREDENTIALS.RISAI, issuer, subject: holder }),
  ],
  [
    'CredentialCreate (relief eligibility)',
    buildEligibilityCredentialTx({
      eventCode: RELIEF_SCENARIO.eventCode,
      issuer,
      origin: 'https://xrp.eco',
      result: eligibility,
    }),
  ],
  ['EscrowCreate (RLUSD relief grant)', grant!.createTx],
  ['EscrowFinish (relief claim)', buildClaimTx(ledgerGrant, household.wallet, grant!.fulfillment)],
  ['EscrowCancel (relief reclaim)', buildReclaimTx(ledgerGrant, holder)],
  ['AccountSet (DepositAuth)', requireDepositAuthTx(holder)],
  [
    'DepositPreauth (proxy credential)',
    preauthorizeCredentialTx({ account: holder, issuer, kind: 'DAIRI' }),
  ],
  [
    'EscrowFinish (proxy with CredentialIDs)',
    {
      ...buildClaimTx(ledgerGrant, issuer, grant!.fulfillment),
      CredentialIDs: ['D'.repeat(64)],
    },
  ],
])('%s encodes and decodes unchanged', (_, built) => {
  const tx = { Fee: '10', Sequence: 1, ...built };

  expect(decode(encode(tx))).toEqual(tx);
});
