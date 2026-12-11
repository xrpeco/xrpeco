import { setupFbtee } from 'fbtee';
import { expect, test, vi } from 'vite-plus/test';
import { FATE_REFUSALS } from '../../fate/refusals.ts';
import {
  formatFriendlyError,
  httpStatusText,
  isUnexplainedError,
  ledgerResultText,
} from '../formatError.ts';

// No translations: fbs answers in the English source, which is what these assertions read.
setupFbtee({ translations: {} });

test('a tec result after sending says why, that only the fee was charged, and keeps the code', () => {
  const text = formatFriendlyError('tecUNFUNDED_PAYMENT');

  expect(text).toMatch(/not enough balance/i);
  expect(text).toMatch(/only its small network fee/i);
  expect(text).toContain('(tecUNFUNDED_PAYMENT)');
});

test('a result the ledger never applied says nothing was charged, not that a fee was', () => {
  const text = formatFriendlyError(
    'tefPAST_SEQ: This sequence number has already passed.; the transaction is not in a validated ledger, so another one used the Sequence',
  );

  expect(text).toMatch(/nothing was charged/i);
  expect(text).not.toMatch(/fee/i);
  expect(text).toContain('(tefPAST_SEQ)');
});

test('a code without its own sentence still gets its class outcome and stays visible', () => {
  const text = formatFriendlyError('tecSOMETHING_NEW');

  expect(text).toMatch(/only its small network fee/i);
  expect(text).toContain('(tecSOMETHING_NEW)');
});

test('a dry run says nothing was signed and claims no fee', () => {
  const text = ledgerResultText('tecNO_DST_INSUF_XRP', 'simulated');

  expect(text).toMatch(/nothing was signed/i);
  expect(text).not.toMatch(/fee/i);
  expect(text).toMatch(/at least 1 XRP/);
  expect(text).toContain('(tecNO_DST_INSUF_XRP)');
});

test('one inner of a Batch gets the reason and code without a fee claim of its own', () => {
  const text = ledgerResultText('tecNO_TARGET', 'inner');

  expect(text).toMatch(/no longer on the ledger/i);
  expect(text).not.toMatch(/fee|refused this transaction/i);
  expect(text).toContain('(tecNO_TARGET)');
});

test('a message the app already worded, even one naming a code, is shown as written', () => {
  for (const text of [
    'This donation box was not found.',
    'Too many searches. Wait a minute and try again.',
    'Neither the vouchers nor the XRP moved. The ledger refused this transaction (tecNO_PERMISSION)',
    'Paid 15000 XRP in 500 parts.',
  ]) {
    expect(formatFriendlyError(text)).toBe(text);
  }
});

test('an HTTP failure reads by its status, whichever client threw it', () => {
  expect(formatFriendlyError('[POST] "/api/posts": 503 Service Unavailable')).toBe(
    httpStatusText(503),
  );
  expect(formatFriendlyError('HTTP 429')).toBe(httpStatusText(429));
  expect(formatFriendlyError('404')).toBe(httpStatusText(404));
  expect(formatFriendlyError('[GET] "/api/match": 422 Unprocessable Entity')).toBe(
    httpStatusText(422),
  );
  expect(httpStatusText(422)).not.toContain('422');
});

test('a signed request refused with 400 points at the device clock; 425 says the clock is ahead', () => {
  expect(httpStatusText(400, { signed: true })).toMatch(/date and time/);
  expect(httpStatusText(400)).not.toMatch(/date and time/);
  expect(httpStatusText(425)).toMatch(/ahead/);
});

test('a slow node is a timeout, not a server error, even when the milliseconds contain 500', () => {
  expect(formatFriendlyError('timed out after 15000 ms')).toBe(
    formatFriendlyError('The operation was aborted due to timeout'),
  );
  expect(formatFriendlyError('timed out after 15000 ms')).not.toBe(httpStatusText(500));
});

test('a transaction not yet validated may still land, so the person is told to check first', () => {
  expect(formatFriendlyError('not validated within 60000 ms')).toMatch(/may still go through/i);
});

test('a timed-out transaction is identified by its ID, even when its last error was a dropped connection', () => {
  const id = 'AB'.repeat(32);
  const text = formatFriendlyError(
    `not validated within 60000 ms (last error: Failed to fetch) [tx ${id}]`,
  );

  expect(text).toMatch(/may still go through/i);
  expect(text).toContain(id);
});

test('a transaction past its LastLedgerSequence is reported as not charged and sendable again', () => {
  const text = formatFriendlyError(
    'ledger 123 is past LastLedgerSequence 120 and the transaction is not in it',
  );

  expect(text).toMatch(/nothing was charged/i);
  expect(text).toMatch(/send it again/i);
});

test('a missing account from rippled reads as not ready to use yet, not as a missing page', () => {
  expect(formatFriendlyError('account_info: Account not found.')).toBe(
    formatFriendlyError('actNotFound'),
  );
  expect(formatFriendlyError('actNotFound')).toMatch(/not ready to use yet/);
});

test('a Safari passkey cancel and a Chrome NotAllowedError read the same', () => {
  expect(formatFriendlyError('This request has been cancelled by the user.')).toBe(
    formatFriendlyError(
      'the passkey prompt was dismissed or timed out (The operation either timed out or was not allowed.)',
    ),
  );
});

test('Japanese text is shown as written', () => {
  expect(formatFriendlyError('通信に失敗しました。')).toBe('通信に失敗しました。');
});

test('an English message the app did not word reads as unexpected in a Japanese UI, and stays as written in English', () => {
  const raw = 'The sealed recovery phrase no longer parses.';

  expect(formatFriendlyError(raw)).toBe(raw);

  vi.stubGlobal('document', { documentElement: { lang: 'ja-JP' } });

  try {
    expect(formatFriendlyError(raw)).toMatch(/unexpected/);
    expect(isUnexplainedError(raw)).toBe(true);
    expect(formatFriendlyError('通信に失敗しました。')).toBe('通信に失敗しました。');
    expect(isUnexplainedError('not validated within 60000 ms')).toBe(false);
  } finally {
    vi.unstubAllGlobals();
  }
});

test('every refusal code the fate server sends reads as a sentence, with its detail kept', () => {
  for (const code of Object.values(FATE_REFUSALS)) {
    expect(formatFriendlyError(code)).not.toMatch(/^[A-Z_:]+$|[A-Z]{3,}_[A-Z]/);
  }

  expect(formatFriendlyError(FATE_REFUSALS.walletHasCampaign)).toMatch(
    /already has a donation box/,
  );
  expect(formatFriendlyError(`${FATE_REFUSALS.notPayout}:ABC123`)).toContain('ABC123');
});

test('a server crash hidden behind fate reads as a temporary server problem', () => {
  expect(formatFriendlyError('Internal server error.')).toBe(httpStatusText(500));
});

test('txnNotFound and rippled Transaction not found read as a friendly not-on-ledger message in both languages', () => {
  expect(formatFriendlyError('txnNotFound')).toMatch(/not on the ledger yet/);
  expect(formatFriendlyError('tx: Transaction not found')).toMatch(/not on the ledger yet/);
  expect(isUnexplainedError('tx: Transaction not found')).toBe(false);
});
