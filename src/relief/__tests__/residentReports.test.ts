import { expect, test } from 'vite-plus/test';
import { residenceLink } from '../../identity/residence.ts';
import { residentReports } from '../residentReports.ts';

const SUMIDA = '13107';
const KOTO = '13108';

const residence = (subject: string, ward: string, accepted = true, expired = false) => ({
  Subject: subject,
  accepted,
  expired,
  link: residenceLink({ method: 'mynumber', municipality: ward, since: '20200401' }),
});

const post = (id: string, address: string) => ({ address, id });

test('only accepted, unexpired residence credentials for this ward make a report count, once per account', () => {
  const credentials = [
    residence('rResident', SUMIDA),
    residence('rOtherWard', KOTO),
    residence('rNotAccepted', SUMIDA, false),
    residence('rExpired', SUMIDA, true, true),
  ];
  const posts = [
    post('p1', 'rResident'),
    post('p2', 'rResident'),
    post('p3', 'rOtherWard'),
    post('p4', 'rNotAccepted'),
    post('p5', 'rExpired'),
    post('p6', 'rFreshKey'),
  ];

  expect(residentReports(posts, credentials, SUMIDA).map(({ id }) => id)).toEqual(['p1']);
  expect(residentReports(posts, credentials, KOTO).map(({ id }) => id)).toEqual(['p3']);
});
