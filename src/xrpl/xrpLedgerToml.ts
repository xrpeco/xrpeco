// A JSON string is a TOML 1.0 basic string, except that TOML also forbids a raw DEL.
const tomlString = (text: string) => JSON.stringify(text).replaceAll('\u007F', String.raw`\u007F`);

type ListedAccount = { address: string; desc: string };

/** The `network` value xrp-ledger.toml uses for each XRPL network. */
export const tomlNetwork = (network: 'xrpl:mainnet' | 'xrpl:testnet') =>
  network === 'xrpl:mainnet' ? 'main' : 'testnet';

export const xrpLedgerToml = ({
  accounts,
  network,
}: {
  accounts: ReadonlyArray<ListedAccount>;
  network: 'xrpl:mainnet' | 'xrpl:testnet';
}) => {
  const lines = [
    '# Accounts xrpeco operates (its verifier, and on testnet its faucet). Donation boxes are not listed: each belongs to its organizer.',
  ];

  for (const account of accounts) {
    lines.push(
      '',
      '[[ACCOUNTS]]',
      `address = ${tomlString(account.address)}`,
      `network = ${tomlString(tomlNetwork(network))}`,
      `desc = ${tomlString(account.desc)}`,
    );
  }

  return `${lines.join('\n')}\n`;
};
