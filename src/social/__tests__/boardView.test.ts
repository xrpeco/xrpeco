import { expect, test, vi } from 'vite-plus/test';
// The badge and placeholder words go through fbs, which needs the locale set up as the app does.
import '../../lib/localeSetup.ts';
import { fakeLedger, signedMessage, testWallet } from '../../test/fakes.ts';
import { boardSearchPlaceholder, moreAction } from '../boardFeed.ts';
import {
  postMessage,
  postSignatureOk,
  signIfAccountOpen,
  type PostFields,
  type PostView,
} from '../post.ts';
import { absoluteTime, contentBadge, placeLabel, signatureBadge } from '../postCardView.ts';

const wallet = testWallet(5);
const now = 1_795_000_000;

const fields: PostFields = {
  address: wallet.address,
  area: '',
  at: now,
  body: '水があります。',
  kind: 'OFFER',
  photo: '',
  prefecture: '熊本県',
};

const view = (message: string, signature: string, publicKey: string): PostView => ({
  address: fields.address,
  at: fields.at,
  authorPublic: false,
  body: fields.body,
  id: 'p',
  kind: fields.kind,
  lat: null,
  lng: null,
  message,
  photo: null,
  prefecture: fields.prefecture,
  publicKey,
  reports: 0,
  signature,
  verdict: null,
});

test('a listed post whose message the server altered fails the signature check', () => {
  const { k, m, s } = signedMessage(wallet, postMessage(fields));

  expect(postSignatureOk(view(m, s, k), now)).toBe(true);
  expect(postSignatureOk(view(m.replace('水', '火'), s, k), now)).toBe(false);
  expect(signatureBadge(false).label()).toMatch(/署名が一致しません/);
});

test('the content badge appears only for warnings and never carries the score', () => {
  expect(contentBadge('unverified')).toBeNull();
  expect(contentBadge('caution')?.label()).not.toMatch(/\d/);
  expect(contentBadge('flagged')?.label()).not.toMatch(/\d/);
  expect(signatureBadge(true).label()).not.toMatch(/\d/);
});

// Japanese is the app's default locale (src/lib/localeSetup.ts), so the words a first-time reader sees are asserted.
test('the signature badge says the wallet key signed it, not the ledger', () => {
  for (const ok of [true, false]) {
    expect(signatureBadge(ok).label()).not.toMatch(/XRPL で署名|台帳で署名|台帳に記録/);
  }
  expect(signatureBadge(true).label()).toMatch(/ウォレット鍵で署名/);
  expect(signatureBadge(true).label()).toMatch(/台帳には載りません/);
});

test('one more button: shows what is loaded first, then fetches older', () => {
  expect(moreAction(30, 12, true)).toBe('show');
  expect(moreAction(12, 12, true)).toBe('older');
  expect(moreAction(12, 12, false)).toBeNull();
});

test('the search placeholder names what is searched', () => {
  const text = boardSearchPlaceholder();
  expect(text).toMatch(/本文/);
  expect(text).toMatch(/都道府県/);
  expect(text).toMatch(/アドレス/);
});

test('the place label drops a prefecture already shown, and the time is absolute', () => {
  const place = { municipality: '球磨村', prefecture: '熊本県' as const };
  expect(placeLabel(place, '熊本県', 'en-US')).toBe('球磨村');
  expect(placeLabel(place, null, 'ja-JP')).toBe('熊本県球磨村');
  expect(placeLabel(place, null, 'en-US')).toBe('球磨村, Kumamoto');
  expect(absoluteTime(now, 'en-US')).toMatch(/2026/);
});

test('a report or photo post from an unopened account is stopped before signing', async () => {
  const sign = vi.fn(async () => 'signed');
  const missing = fakeLedger({
    account_info: () => {
      throw new Error('actNotFound');
    },
  });
  const open = fakeLedger({
    account_info: () => ({ account_data: { Balance: '20000000', OwnerCount: 0 }, ledger_index: 1 }),
  });

  expect(await signIfAccountOpen(missing.client, wallet.address, sign)).toBeNull();
  expect(sign).not.toHaveBeenCalled();
  expect(await signIfAccountOpen(open.client, wallet.address, sign)).toBe('signed');
});
