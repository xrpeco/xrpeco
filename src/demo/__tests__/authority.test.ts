import { expect, test } from 'vite-plus/test';
import { residenceOf } from '../../identity/residence.ts';
import { fromHex } from '../../xrpl/hex.ts';
import {
  certificateRevoked,
  evidenceKey,
  residenceCreateTx,
  verifyDocument,
  verifyJuminhyo,
} from '../authority.ts';

const secret = 'test-identity-secret';
const verify = (document: string, pin: string) => verifyDocument(secret, { document, pin });

test('the My Number certificate shows residence since it was issued, a licence only who the holder is', async () => {
  const card = await verify(' mynumber-13108-0002 ', 'eco2026');
  const licence = await verify('LICENSE-13108-0002', '1234');

  expect(card).toMatchObject({ method: 'mynumber', municipality: '13108', since: '20230401' });
  expect(licence).toMatchObject({ evidence: null, method: 'license', since: null });
  // The same person on both documents: verifying the second moves the first's credential.
  expect('person' in card && 'person' in licence && card.person === licence.person).toBe(true);
});

test('a wrong secret, an unknown document or a certificate revoked by a move is refused', async () => {
  expect(await verify('MYNUMBER-13107-0001', '1234')).toEqual({ refused: 'wrong_secret' });
  expect(await verify('MYNUMBER-99999-0000', 'eco2026')).toEqual({ refused: 'unknown_document' });
  expect(await verify('MYNUMBER-13123-0005', 'eco2026')).toEqual({ refused: 'revoked' });
});

test('the revocation sweep sees a revoked or unknown certificate as ended', async () => {
  const revoked = await certificateRevoked(secret);

  expect(revoked(await evidenceKey(secret, 'JPKI-0001'))).toBe(false);
  expect(revoked(await evidenceKey(secret, 'JPKI-0005'))).toBe(true);
  expect(revoked(await evidenceKey(secret, 'JPKI-9999'))).toBe(true);
});

test('a 住民票 counts for 90 days after issue and gives the date the holder took up the address', async () => {
  const juminhyo = {
    birth: '1948-03-02',
    issuedOn: '2026-09-03',
    municipality: '13107',
    name: 'サトウ ハナ',
    since: '1980-04-01',
  };
  const now = new Date('2026-12-02T00:00:00Z');

  expect(await verifyJuminhyo(secret, juminhyo, now)).toMatchObject({
    method: 'counter',
    since: '19800401',
  });
  expect(await verifyJuminhyo(secret, { ...juminhyo, issuedOn: '2026-09-02' }, now)).toEqual({
    refused: 'juminhyo_old',
  });
  expect(await verifyJuminhyo(secret, { ...juminhyo, issuedOn: '2026-12-03' }, now)).toEqual({
    refused: 'juminhyo_old',
  });
});

test('the register writes only ward, document kind and date, which the app reads back', () => {
  const tx = residenceCreateTx({
    checked: { method: 'mynumber', municipality: '13107', since: '20210901' },
    issuer: 'rH9ESAdrFfDAZtCZGa7JiwNJfKnC6CmGFQ',
    now: new Date('2026-12-01T00:00:00Z'),
    subject: 'r3sNTMefq5gsRumMYsNznnX6yzzxVH6dTC',
  });
  const link = new TextDecoder().decode(fromHex(String(tx.URI)));

  expect(link).toBe('xrp.eco/jumin/v2/13107/mynumber/20210901');
  expect(residenceOf({ accepted: true, expired: false, link })).toEqual({
    method: 'mynumber',
    municipality: '13107',
    since: '20210901',
  });
});
