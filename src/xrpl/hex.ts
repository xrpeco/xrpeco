import { bytesToHex, hexToBytes } from 'xrp-dev/crypto';

export const utf8 = (text: string): Uint8Array => new TextEncoder().encode(text);

export const fromHex = (hex: string): Uint8Array => hexToBytes(hex);

export const hexUtf8 = (text: string): string => bytesToHex(utf8(text));

/** Strict UTF-8 of ledger hex (memos, URIs); null when it is not valid hex or not valid UTF-8. */
export const utf8FromHex = (hex: string): string | null => {
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(fromHex(hex));
  } catch {
    return null;
  }
};

export const toBase64Url = (bytes: Uint8Array) =>
  btoa(String.fromCharCode(...bytes))
    .replaceAll('+', '-')
    .replaceAll('/', '_')
    .replace(/=+$/, '');

export const fromBase64Url = (text: string) =>
  Uint8Array.from(atob(text.replaceAll('-', '+').replaceAll('_', '/')), (char) =>
    char.charCodeAt(0),
  );
