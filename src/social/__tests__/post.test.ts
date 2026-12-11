import { expect, test } from 'vite-plus/test';
import { signedMessage, testWallet } from '../../test/fakes.ts';
import { utf8 } from '../../xrpl/hex.ts';
import { photoHash, photoType } from '../photo.ts';
import { checkPost, postMessage, type PostFields } from '../post.ts';

const wallet = testWallet(5);
const other = testWallet(6);
const now = 1_795_000_000;

const fields: PostFields = {
  address: wallet.address,
  area: '32.80,130.71',
  at: now,
  body: '水と毛布があります。\n公民館の前で配っています。',
  kind: 'OFFER',
  photo: '',
  prefecture: '熊本県',
};

const sign = (input: PostFields, signer = wallet) => signedMessage(signer, postMessage(input));

test('accepts a signed post, including a multi-line body and no area', () => {
  expect(checkPost(sign(fields), now)).toEqual(fields);
  expect(checkPost(sign({ ...fields, area: '' }), now)).toEqual({ ...fields, area: '' });
});

test('rejects a post whose body was changed after signing', () => {
  const report = sign(fields);

  expect(checkPost({ ...report, m: report.m.replace('毛布', '食料') }, now)).toBeNull();
});

test('accepts a post up to ten minutes ahead and rejects one a second later', () => {
  const ahead = { ...fields, at: now + 600 };

  expect(checkPost(sign(ahead), now)).toEqual(ahead);
  expect(checkPost(sign({ ...fields, at: now + 601 }), now)).toBeNull();
});

// A post signed offline waits in the outbox until there is signal, so its age alone never refuses it.
test('accepts a post signed three days before it reaches the server', () => {
  expect(checkPost(sign(fields), now + 3 * 24 * 60 * 60)).toEqual(fields);
});

test('accepts a body of 280 characters and rejects 281', () => {
  const longest = { ...fields, body: 'あ'.repeat(280) };

  expect(checkPost(sign(longest), now)).toEqual(longest);
  expect(checkPost(sign({ ...fields, body: 'あ'.repeat(281) }), now)).toBeNull();
});

test('rejects an unknown kind and a precise location', () => {
  const m = postMessage(fields).replace('\nOFFER\n', '\nSELL\n');

  expect(checkPost(signedMessage(wallet, m), now)).toBeNull();
  expect(checkPost(sign({ ...fields, area: '32.8031,130.7079' }), now)).toBeNull();
});

test('rejects a post signed by a key other than the named address', () => {
  expect(checkPost(sign(fields, other), now)).toBeNull();
});

const jpeg = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3]);

test('carries a photo hash and prefecture under the signature', () => {
  const withPhoto = { ...fields, photo: photoHash(jpeg) };
  const report = sign(withPhoto);

  expect(checkPost(report, now)).toEqual(withPhoto);
  expect(
    checkPost({ ...report, m: report.m.replace(withPhoto.photo, photoHash(jpeg.slice(1))) }, now),
  ).toBeNull();
  expect(checkPost(sign({ ...fields, photo: 'abc' }), now)).toBeNull();
  // SAFETY: a deliberately invalid prefecture, to prove checkPost rejects what the type would forbid.
  expect(checkPost(sign({ ...fields, prefecture: 'Kumamoto' as '熊本県' }), now)).toBeNull();
});

test('still verifies v1 posts, which had no prefecture or photo', () => {
  const m = ['xrp.eco/post/v1', wallet.address, 'INFO', String(now), '', '古い投稿'].join('\n');

  expect(checkPost(signedMessage(wallet, m), now)).toEqual({
    ...fields,
    area: '',
    body: '古い投稿',
    kind: 'INFO',
    prefecture: '',
  });
});

test('accepts JPEG and WebP up to 1.5 MB as photos, nothing else', () => {
  const webp = new Uint8Array([...utf8('RIFF'), 0, 0, 0, 0, ...utf8('WEBPVP8 ')]);
  const png = new Uint8Array([0x89, ...utf8('PNG'), 0x0d, 0x0a]);
  const largest = new Uint8Array(1_500_000);
  const huge = new Uint8Array(1_500_001);
  largest.set(jpeg);
  huge.set(jpeg);

  expect(photoType(jpeg)).toBe('image/jpeg');
  expect(photoType(webp)).toBe('image/webp');
  expect(photoType(largest)).toBe('image/jpeg');
  expect(photoType(png)).toBeNull();
  expect(photoType(huge)).toBeNull();
  expect(photoType(utf8('<svg onload=alert(1)>'))).toBeNull();
});
