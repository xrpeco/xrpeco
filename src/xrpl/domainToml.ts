import { env } from 'void/env';
import { faucetAddress } from '../ops/health.ts';
import { verifierAddress } from './verifier.ts';
import { xrpLedgerToml } from './xrpLedgerToml.ts';

/**
 * Only accounts xrpeco itself operates: the verifier, which issues the thank-you cranes (ECO_SENBAZURU) and the SONAE
 * release records (ECO_KAIHO), and on testnet the faucet, whose Domain also names this site. A box belongs
 * to its organizer, so it is never listed here. The relief issuer and the resident register are stand-ins for a
 * municipality, whose own domain would list them.
 */
export const listedToml = () => {
  const verifier = verifierAddress(env);
  const faucet = faucetAddress(env);

  return xrpLedgerToml({
    accounts: [
      ...(verifier
        ? [{ address: verifier, desc: 'xrpeco verifier: issues ECO_SENBAZURU and ECO_KAIHO' }]
        : []),
      ...(faucet
        ? [
            {
              address: faucet,
              desc: 'xrpeco testnet faucet: sends test XRP',
            },
          ]
        : []),
    ],
    network: env.XRPL_NETWORK,
  });
};
