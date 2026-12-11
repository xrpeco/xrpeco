import { expect, test } from 'vite-plus/test';
import {
  addressesInvalid,
  devicePushState,
  parseAddresses,
  resolvePushState,
} from '../pushControlState.ts';

const genesis = 'rHb9CJAWyB4rj91VRWn96DkukG4bwdtyTh';

test('devicePushState: unsupported beats missing key beats denied', () => {
  expect(
    devicePushState({ addToHomeScreen: false, permission: 'denied', supported: false }, 'key'),
  ).toBe('unsupported');
  expect(
    devicePushState({ addToHomeScreen: false, permission: 'denied', supported: true }, null),
  ).toBe('unconfigured');
  expect(
    devicePushState({ addToHomeScreen: false, permission: 'denied', supported: true }, 'key'),
  ).toBe('denied');
  expect(
    devicePushState({ addToHomeScreen: false, permission: 'default', supported: true }, 'key'),
  ).toBe('checking');
});

test('resolvePushState: subscription is only read once the device check passes', () => {
  expect(resolvePushState('denied', true, true)).toBe('denied');
  expect(resolvePushState('checking', false, true)).toBe('checking');
  expect(resolvePushState('checking', true, true)).toBe('subscribed');
  expect(resolvePushState('checking', true, false)).toBe('ready');
});

test('parseAddresses splits on spaces, commas and the Japanese comma', () => {
  expect(parseAddresses(` a, b、 c  `)).toEqual(['a', 'b', 'c']);
  expect(parseAddresses('   ')).toEqual([]);
});

test('addressesInvalid rejects more than 10 or any malformed address', () => {
  expect(addressesInvalid([])).toBe(false);
  expect(addressesInvalid([genesis])).toBe(false);
  expect(addressesInvalid(['not-an-address'])).toBe(true);
  expect(addressesInvalid(Array.from({ length: 11 }, () => genesis))).toBe(true);
});

test('devicePushState: an iPhone Safari tab is told to add the app to the Home Screen', () => {
  expect(
    devicePushState({ addToHomeScreen: true, permission: null, supported: false }, 'key'),
  ).toBe('install');
  expect(
    devicePushState({ addToHomeScreen: false, permission: null, supported: false }, 'key'),
  ).toBe('unsupported');
});
