import * as v from 'valibot';
import { expect, test } from 'vite-plus/test';
import { CAMPAIGN_ID } from '../../campaign/id.ts';
import { joinBoxes, reminderNotice } from '../reminder.ts';

test('the reminder opens the usual boxes with the usual amount', () => {
  expect(reminderNotice({ amount: '5', boxes: joinBoxes(['a1', 'b-2']) })).toMatchObject({
    tag: 'give-reminder',
    url: '/give?to=a1%2Cb-2&amount=5',
  });
  expect(reminderNotice({ amount: '2.5', boxes: '|a1|' }).url).toBe('/give?to=a1&amount=2.5');
});

test('a reminder with nothing chosen still opens /give', () => {
  expect(reminderNotice({ amount: '', boxes: '' })).toMatchObject({
    tag: 'give-reminder',
    url: '/give',
  });
});

test('box ids that could break the list or the URL are refused', () => {
  expect(v.is(CAMPAIGN_ID, 'abc_12-x')).toBe(true);
  expect(v.is(CAMPAIGN_ID, 'a|b')).toBe(false);
  expect(v.is(CAMPAIGN_ID, 'a,b')).toBe(false);
  expect(v.is(CAMPAIGN_ID, '')).toBe(false);
});
