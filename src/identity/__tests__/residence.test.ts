import { expect, test } from 'vite-plus/test';
import { residenceLink, residenceOf } from '../residence.ts';

test('a residence credential counts only when accepted, unexpired and in the register’s format', () => {
  const link = residenceLink({ method: 'license', municipality: '13108', since: null });

  expect(link).toBe('xrp.eco/jumin/v2/13108/license/-');
  expect(residenceOf({ accepted: true, expired: false, link })).toEqual({
    method: 'license',
    municipality: '13108',
    since: null,
  });
  expect(residenceOf({ accepted: false, expired: false, link })).toBeNull();
  expect(residenceOf({ accepted: true, expired: true, link })).toBeNull();
  expect(
    residenceOf({ accepted: true, expired: false, link: 'xrp.eco/jumin/v2/13108/selfie/-' }),
  ).toBeNull();
});
