import { bytesToHex } from 'xrp-dev/crypto';

/**
 * A fresh call room name. It is the only secret of a call, shared by link or QR, so it carries 64 random bits:
 * 32 bits could be tried in full against the signalling socket, which has no sign-in.
 */
export const newRoomCode = () =>
  `eco-${bytesToHex(crypto.getRandomValues(new Uint8Array(8))).toLowerCase()}`;
