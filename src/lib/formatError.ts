import { fbs } from 'fbtee';
import * as v from 'valibot';
import { FATE_REFUSALS, type FateRefusal } from '../fate/refusals.ts';
import type { DestinationProblem } from '../xrpl/destination.ts';

/** The body of a refused API call: `{ error: <code> }`. */
export const errorBody = v.object({ error: v.string() });

/** Why a Payment's receiving account refuses it; the dry run and the ledger's own refusal share these words. */
export const destinationText = (problem: DestinationProblem) =>
  problem === 'below_reserve'
    ? fbs(
        'This address is not ready to use yet. The first payment it receives must be at least 1 XRP.',
        'Send error: the receiving address is not ready to use yet; its first payment must be at least 1 XRP',
      )
    : problem === 'needs_tag'
      ? fbs(
          'This address needs a destination tag (a number that tells the receiver which account or purpose to credit). Ask the receiver for the number, or open it again from a link that has the tag in it, such as the directory.',
          'Send error: the receiving address requires a destination tag; ask for it or open a link that has it',
        )
      : fbs(
          'This address only accepts payments from senders it has approved.',
          'Send error: destination uses deposit authorization',
        );

const notActivated = () =>
  fbs(
    'This account is not ready to use yet (it first needs to receive at least 1 XRP; on the test network, get test XRP).',
    'Error: XRPL account not found, so it is not ready to use until it receives its first XRP',
  );

const notEnoughBalance = () =>
  fbs(
    'There is not enough balance for this amount plus the reserve the ledger keeps locked. Send less or add XRP, then try again.',
    'Ledger result: the sender lacks XRP for the amount, the fee or the reserve',
  );

const notThere = () =>
  fbs(
    'What this transaction points to is no longer on the ledger: it may already be finished, returned or deleted. Reload the page to see where it stands.',
    'Ledger result: the escrow, credential or other entry the transaction names is gone',
  );

const busy = () =>
  fbs(
    'The XRP Ledger is busy right now. Wait a moment and send again.',
    'Ledger result: the server did not forward or queue the transaction under load',
  );

const sequenceTaken = () =>
  fbs(
    'Another transaction from this wallet was in the way. Wait a few seconds and send again.',
    'Ledger result: the account sequence moved on (another transaction went first)',
  );

const ticketUsed = () =>
  fbs(
    'This offline payment was already used, so it cannot be sent again.',
    'Ledger result: the Ticket the transaction was signed with is already consumed',
  );

const tokenReserve = () =>
  fbs(
    'Holding a new token needs more XRP set aside as reserve. Add XRP to this wallet, then try again.',
    'Ledger result: no XRP for the reserve of a new trust line',
  );

// Meanings checked against xrpl.org's tec/tef/tel/tem/ter code pages; tecNO_LINE for a token escrow whose receiver
// has no trust line is rippled's (src/relief/ledger.ts). Only codes the app's own transactions can meet are spelled out.
const reasons = {
  tecCRYPTOCONDITION_ERROR: () =>
    fbs(
      'The claim code does not match. Check the code and try again.',
      'Ledger result: the escrow fulfillment does not match its condition',
    ),
  tecDST_TAG_NEEDED: () => destinationText('needs_tag'),
  tecDUPLICATE: () =>
    fbs(
      'This already exists on the ledger, so nothing new was made. Reload the page to see it.',
      'Ledger result: the object the transaction would create already exists',
    ),
  tecEXPIRED: () =>
    fbs(
      'The expiry time it sets has already passed. Reload the page and try again.',
      'Ledger result: the object would be created already expired',
    ),
  tecINSUF_RESERVE_LINE: tokenReserve,
  tecINSUFF_FEE: notEnoughBalance,
  tecINSUFFICIENT_RESERVE: notEnoughBalance,
  tecNO_DST: () => destinationText('below_reserve'),
  tecNO_DST_INSUF_XRP: () => destinationText('below_reserve'),
  tecNO_ENTRY: notThere,
  tecNO_LINE: () =>
    fbs(
      'An account in this transaction does not hold a trust line for this token yet. It must add one first.',
      'Ledger result: the receiver has no trust line for the token',
    ),
  tecNO_LINE_INSUF_RESERVE: tokenReserve,
  tecNO_PERMISSION: () =>
    fbs(
      'The ledger does not allow this right now (for example, its time window is not open, or the receiver accepts only approved senders).',
      'Ledger result: no permission, such as an escrow time window or deposit authorization',
    ),
  tecNO_TARGET: notThere,
  tecOBJECT_NOT_FOUND: notThere,
  tecPATH_DRY: () =>
    fbs(
      'No way was found to deliver this token: the receiver may not hold a trust line for it, or this wallet may hold too little of it.',
      'Ledger result: no path could carry any of the payment',
    ),
  tecPATH_PARTIAL: () =>
    fbs(
      'The full amount could not be delivered at this price. The rate may have moved; try again.',
      'Ledger result: the path could carry only part of the payment',
    ),
  tecUNFUNDED: notEnoughBalance,
  tecUNFUNDED_OFFER: notEnoughBalance,
  tecUNFUNDED_PAYMENT: notEnoughBalance,
  tefMAX_LEDGER: () =>
    fbs(
      'It did not reach a ledger before its deadline. Send it again.',
      'Ledger result: LastLedgerSequence passed before the transaction was included',
    ),
  tefNO_TICKET: ticketUsed,
  tefPAST_SEQ: sequenceTaken,
  temREDUNDANT: () =>
    fbs(
      'This would change nothing, for example a payment to the same wallet.',
      'Ledger result: the transaction would do nothing',
    ),
  terINSUF_FEE_B: notEnoughBalance,
  terNO_ACCOUNT: notActivated,
  terPRE_SEQ: sequenceTaken,
  terPRE_TICKET: ticketUsed,
} satisfies Record<string, () => string>;

const classReason = (code: string) => {
  if (code.startsWith('tel')) {
    return busy();
  }

  if (code.startsWith('tem')) {
    return fbs(
      'This is a problem in the app, not something you did. Reload the page and try again.',
      'Ledger result: the app built a malformed transaction (tem)',
    );
  }

  if (code.startsWith('ter')) {
    return fbs('Wait a moment and try again.', 'Ledger result: retry later (ter)');
  }

  if (code.startsWith('tef')) {
    return fbs('Reload the page and try again.', 'Ledger result: cannot apply any more (tef)');
  }

  return fbs(
    'Reload the page to check where things stand before trying again.',
    'Ledger result: refused for another reason (tec)',
  );
};

/**
 * One sentence for an XRPL engine result, with the code kept in brackets so it can be looked up.
 * `sent`: the transaction reached the ledger, so a tec result cost its fee and anything else cost nothing.
 * `simulated`: a dry run, nothing signed. `inner`: one inner of a Batch, which pays no fee of its own.
 */
export const ledgerResultText = (
  code: string,
  stage: 'inner' | 'sent' | 'simulated' = 'sent',
): string => {
  const reason = Object.hasOwn(reasons, code)
    ? reasons[code as keyof typeof reasons]()
    : classReason(code);

  if (stage === 'inner') {
    return fbs(
      [fbs.param('reason', reason), ' (', fbs.param('code', code), ')'],
      'Ledger result: why one inner transaction of a Batch failed, then its XRPL result code',
    );
  }

  const outcome =
    stage === 'simulated'
      ? fbs(
          'The ledger would refuse this, so nothing was signed.',
          'Ledger result: a dry run predicts a refusal before signing',
        )
      : code.startsWith('tec')
        ? fbs(
            'The ledger refused this transaction and charged only its small network fee.',
            'Ledger result: refused after it was included in a ledger, which costs the fee (tec)',
          )
        : fbs(
            'The ledger did not take this transaction, so nothing was charged.',
            'Ledger result: never included in a ledger, so no fee (tef, tel, tem, ter)',
          );

  return fbs(
    [
      fbs.param('outcome', outcome),
      ' ',
      fbs.param('reason', reason),
      ' (',
      fbs.param('code', code),
      ')',
    ],
    'Ledger result: what happened, why and what to do, then the XRPL result code in brackets',
  );
};

/** What an HTTP status means for the person. `signed`: the request carried a time-stamped signature from this device. */
export const httpStatusText = (status: number, { signed = false } = {}): string => {
  if (status === 401) {
    return fbs('You need to log in. Log in and try again.', 'Error: not signed in');
  }

  if (status === 403) {
    return fbs('You do not have permission to do this.', 'Error: forbidden');
  }

  if (status === 404) {
    return fbs('The page or data was not found.', 'Error: not found');
  }

  if (status === 425) {
    return fbs(
      'This device’s clock is ahead of the real time. Set the date and time to automatic, then try again.',
      'Error: the server refused a signed message dated in the future',
    );
  }

  if (status === 429) {
    return fbs(
      'Too many requests right now. Wait about a minute and try again.',
      'Error: rate limited',
    );
  }

  if (status >= 500) {
    return fbs(
      'The server has a temporary problem. Wait a moment and try again.',
      'Error: server error',
    );
  }

  return signed
    ? fbs(
        'The server did not accept the signature. Check that this device’s date and time are set to automatic, then try again.',
        'Error: the server refused a signed request, most often because the device clock is off',
      )
    : fbs(
        'The server did not accept this request. Reload the page and try again.',
        'Error: the server refused the request (4xx)',
      );
};

// `detail` is the cited transaction hash for the payout refusals, empty otherwise.
const fateRefusals = {
  [FATE_REFUSALS.campaignMissing]: () =>
    fbs('This donation box was not found.', 'Box: refusal when the donation box does not exist'),
  [FATE_REFUSALS.deadline]: () =>
    fbs(
      'Choose a deadline after today and within three years.',
      'Box: refusal when the deadline is in the past or more than three years ahead',
    ),
  [FATE_REFUSALS.ledgerUnreadable]: (detail: string) =>
    fbs(
      [
        'The ledger could not be read to check ',
        fbs.param('hash', detail),
        '. Nothing was saved; try again.',
      ],
      'Box: refusal when the server could not read a cited transaction from the ledger',
    ),
  [FATE_REFUSALS.notFund]: () =>
    fbs(
      'Only a disaster fund can be released.',
      'Box: refusal when a release is asked for a box that is not a disaster fund',
    ),
  [FATE_REFUSALS.notOrganizer]: () =>
    fbs(
      'Only the organizer of this box can do this. Sign in with the organizer’s account.',
      'Box: refusal when the signed-in account does not own the box',
    ),
  [FATE_REFUSALS.notPayout]: (detail: string) =>
    fbs(
      [
        fbs.param('hash', detail),
        ' is not a successful payment from this box’s account. Cite only payments the box sent.',
      ],
      'Box: refusal when a cited transaction is not a payment the box sent',
    ),
  [FATE_REFUSALS.notValidated]: (detail: string) =>
    fbs(
      [
        fbs.param('hash', detail),
        ' is not confirmed on the ledger yet. Wait a few seconds and save again.',
      ],
      'Box: refusal when a cited payment is not validated yet',
    ),
  [FATE_REFUSALS.photoMissing]: () =>
    fbs(
      'The photo did not finish uploading, so nothing was saved. Choose the photo again, then save.',
      'Box: refusal when the photo named was never stored',
    ),
  [FATE_REFUSALS.signedOut]: () => httpStatusText(401),
  [FATE_REFUSALS.testnetOnly]: () =>
    fbs(
      'Drills run on the test network only.',
      'Box: refusal when a release drill is asked for on mainnet',
    ),
  [FATE_REFUSALS.walletHasCampaign]: () =>
    fbs(
      'This wallet already has a donation box. Each wallet holds one: open it from your account page, or use another wallet.',
      'Box: refusal when the wallet already receives for another box',
    ),
  [FATE_REFUSALS.walletProof]: () =>
    fbs(
      'This wallet could not be confirmed as yours, so nothing was saved. Reload the page and sign again.',
      'Box: refusal when the wallet proof sent with the request did not verify',
    ),
} satisfies Record<FateRefusal, (detail: string) => string>;

const FATE_REFUSAL = /^([A-Z_]+)(?::(\S+))?$/;

// A message that starts with a code is raw: `submitAndWait` results, and xrp-dev's "tefPAST_SEQ: <rippled text>".
// A sentence the app wrote around a code (the code in brackets at the end) is already worded.
const RAW_ENGINE_CODE = /^(te[cfmlr][A-Z_]+)\b/;
// void/client's FetchError ("[POST] "/api/x": 503 Service Unavailable"), `HTTP 503`, or a bare status.
const HTTP_STATUS = /^\[[A-Z]+\] "[^"]*": (\d{3})\b|\bHTTP (\d{3})\b|^(\d{3})$/;

const unexpected = () =>
  fbs(
    'Something unexpected went wrong. Wait a moment and try again.',
    'Error: empty or unknown error',
  );

// The app's own sentences come translated, so in a non-English UI an English one is a raw library or browser message.
// On the server (no document) nothing is known about the reader's language, so the text stays.
const englishUi = () =>
  typeof document === 'undefined' || document.documentElement.lang.startsWith('en');

/** True when the person sees the generic sentence instead of `raw`, so ErrorText can keep `raw` as a detail. */
export const isUnexplainedError = (raw: string) => {
  const shown = formatFriendlyError(raw);

  return shown === unexpected() && shown !== raw.trim() && raw.trim() !== '';
};

/**
 * Words a raw error (an engine code, a network or HTTP failure, a browser exception) for the person. A message the app
 * already worded, in any language, is returned as it is: only the technical shapes below are rewritten.
 */
export const formatFriendlyError = (raw: Error | string | null | undefined): string => {
  const text = raw instanceof Error ? raw.message : (raw ?? '');
  const trimmed = text.trim();

  if (!trimmed) {
    return unexpected();
  }

  // A Japanese message with a stack trace is still raw, so it falls through.
  if (/[\u3040-\u30ff\u4e00-\u9faf]/.test(trimmed) && !trimmed.includes('\n    at ')) {
    return trimmed;
  }

  const refusal = FATE_REFUSAL.exec(trimmed);

  if (refusal && Object.hasOwn(fateRefusals, refusal[1]!)) {
    return fateRefusals[refusal[1] as FateRefusal](refusal[2] ?? '');
  }

  // fate's mask for a server error that was not a FateRequestError.
  if (trimmed === 'Internal server error.') {
    return httpStatusText(500);
  }

  const code = RAW_ENGINE_CODE.exec(trimmed)?.[1];

  if (code) {
    return ledgerResultText(code);
  }

  const lower = trimmed.toLowerCase();

  // WebAuthn's NotAllowedError (xrp-dev words it "the passkey prompt was dismissed"); Safari says "cancelled by the user".
  if (
    lower.includes('notallowederror') ||
    lower.includes('passkey prompt was dismissed') ||
    lower.includes('cancelled by the user') ||
    lower.includes('ceremony')
  ) {
    return fbs(
      'The biometric or passkey check was cancelled. Press the button again and allow it.',
      'Error: passkey prompt cancelled or denied',
    );
  }

  if (lower.includes('prf')) {
    return fbs(
      'This browser or passkey cannot unlock a wallet (it lacks the PRF extension). Use an up-to-date Safari, Chrome, Edge or Firefox with the device’s own passkeys. On Windows you need Windows 11 with the February 2026 update and Chrome or Edge 147 or later, or you can use a phone over the QR code. A wallet made elsewhere opens here from its backup.',
      'Error: passkey PRF extension unsupported',
    );
  }

  if (lower.includes('quotaexceeded')) {
    return fbs(
      'This device’s storage is full. Free up some space and try again.',
      'Error: browser storage quota exceeded',
    );
  }

  // rippled's actNotFound, which xrp-dev passes on as "<method>: Account not found."
  if (lower.includes('actnotfound') || lower.includes('account not found')) {
    return notActivated();
  }

  // xrp-dev gave up waiting while the transaction can still land: telling the person to resend risks paying twice.
  if (lower.startsWith('not validated within')) {
    const id = /\[tx ([0-9A-F]{64})\]/i.exec(trimmed)?.[1];

    return id
      ? fbs(
          [
            'The ledger has not confirmed this transaction yet. It may still go through, so do not send it again yet. Its transaction ID is ',
            fbs.param('id', id),
            '. Wait about a minute, then look up this ID on the public ledger site. It went through only if that transaction is shown as validated and successful.',
          ],
          'Error: a sent transaction was not confirmed in time and may still land; the param is its transaction ID (hash), which the person looks up before sending again',
        )
      : fbs(
          'The ledger has not confirmed this transaction yet. It may still go through, so do not send it again yet: wait about a minute, then on the Wallet page open “See transactions on the public ledger site” and check whether this transaction is shown as validated and successful. Another payment with the same amount and receiver may be an earlier one.',
          'Error: a sent transaction was not confirmed in time and may still land; where on the Wallet page to check before sending again',
        );
  }

  if (
    lower.includes('failed to fetch') ||
    lower.includes('networkerror') ||
    lower.includes('load failed')
  ) {
    return fbs(
      'The connection failed. Check your signal and try again.',
      'Error: network request failed',
    );
  }

  // xrp-dev: the LastLedgerSequence passed and the transaction is in no validated ledger, which tefMAX_LEDGER names.
  if (lower.includes('past lastledgersequence')) {
    return ledgerResultText('tefMAX_LEDGER');
  }

  if (
    lower.includes('timeout') ||
    lower.includes('timed out') ||
    lower.includes('aborted') ||
    lower.includes('aborterror')
  ) {
    return fbs(
      'The response took too long, so it was stopped. Check your connection and try again.',
      'Error: request timed out',
    );
  }

  if (lower.includes('txnnotfound') || lower.includes('transaction not found')) {
    return fbs(
      'This transaction is not on the ledger yet (or does not exist). If you just sent it, wait a few seconds and try again.',
      'Error: transaction not found on the ledger (txnNotFound)',
    );
  }

  if (lower.includes('rate limit') || lower.includes('rate_limited')) {
    return httpStatusText(429);
  }

  const status = HTTP_STATUS.exec(trimmed);

  if (status) {
    return httpStatusText(Number(status[1] ?? status[2] ?? status[3]));
  }

  return englishUi() ? trimmed : unexpected();
};
