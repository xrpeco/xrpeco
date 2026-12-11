import { bytesToHex, sha256 } from 'xrp-dev/crypto';
import { fromHex } from './hex.ts';

export const conditionOf = (preimage: Uint8Array) => ({
  condition: `A0258020${bytesToHex(sha256(preimage))}810120`,
  fulfillment: `A0228020${bytesToHex(preimage)}`,
});

export const newCondition = () => conditionOf(crypto.getRandomValues(new Uint8Array(32)));

export const conditionOfFulfillment = (fulfillment: string) =>
  conditionOf(fromHex(fulfillment.slice('A0228020'.length))).condition;
