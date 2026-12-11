import { expect, test } from 'vite-plus/test';
import { domainFromHex, tomlAccounts } from '../domain.ts';
import { hexUtf8 } from '../hex.ts';

const TOML = `
# xrp-ledger.toml
[METADATA]
modified = 2026-11-01T00:00:00.000Z

[[ACCOUNTS]]
address = "rHb9CJAWyB4rj91VRWn96DkukG4bwdtyTh" # treasury
desc = "Treasury"

[[ACCOUNTS]]
address='rPT1Sjq2YGrBMTttX4GZHjKu9dyfzbpAYe'

[[VALIDATORS]]
address = "rNotAnAccountListedHere1111111111"
`;

test('tomlAccounts reads only [[ACCOUNTS]] addresses', () => {
  expect(tomlAccounts(TOML)).toEqual([
    'rHb9CJAWyB4rj91VRWn96DkukG4bwdtyTh',
    'rPT1Sjq2YGrBMTttX4GZHjKu9dyfzbpAYe',
  ]);
  expect(tomlAccounts('')).toEqual([]);
});

test('domainFromHex accepts only a bare host name', () => {
  expect(domainFromHex(hexUtf8('Example.ORG'))).toBe('example.org');
  expect(domainFromHex(undefined)).toBeNull();
  expect(domainFromHex(hexUtf8('https://example.org'))).toBeNull();
  expect(domainFromHex(hexUtf8('example.org/path'))).toBeNull();
  expect(domainFromHex(hexUtf8('localhost'))).toBeNull();
});

test('tomlAccounts keeps the accounts listed for the network asked about; no network counts on every network', () => {
  const toml = `
[[ACCOUNTS]]
address = "rHb9CJAWyB4rj91VRWn96DkukG4bwdtyTh"

[[ACCOUNTS]]
address = "rUmPFmwBDoQJpfA3vRPbwCikGzDFEdYgBq"
network = "testnet"
`;

  expect(tomlAccounts(toml, 'main')).toEqual(['rHb9CJAWyB4rj91VRWn96DkukG4bwdtyTh']);
  expect(tomlAccounts(toml, 'testnet')).toEqual([
    'rHb9CJAWyB4rj91VRWn96DkukG4bwdtyTh',
    'rUmPFmwBDoQJpfA3vRPbwCikGzDFEdYgBq',
  ]);
});

// A comment strip written as /\s+#.*$/ backtracks quadratically on a long whitespace run, and the toml of an
// organizer's domain is attacker-controlled (up to the 64 KB readCapped allows). A quadratic parse would overrun
// the test timeout here, so no wall-clock assertion is needed.
test('tomlAccounts parses a 64 KB whitespace line', () => {
  expect(tomlAccounts(`[[ACCOUNTS]]\n${' '.repeat(64_000)}x\naddress = "rTEST1"\n`)).toEqual([
    'rTEST1',
  ]);
});

test('tomlAccounts drops a trailing comment but keeps a # inside a value', () => {
  expect(
    tomlAccounts('[[ACCOUNTS]]\naddress = "rTEST1" # note\n[[ACCOUNTS]]\naddress = "rTEST#2"\n'),
  ).toEqual(['rTEST1', 'rTEST#2']);
});
