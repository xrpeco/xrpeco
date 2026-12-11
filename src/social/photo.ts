import { fbs } from 'fbtee';
import { sha256 } from 'xrp-dev/crypto';
import { bytesToHex } from 'xrp-dev/crypto';
import { utf8 } from '../xrpl/hex.ts';

export const PHOTO_MAX_BYTES = 1_500_000;
const PHOTO_EDGE = 1280;
const PHOTO_QUALITY = 0.8;

type PhotoType = 'image/webp' | 'image/jpeg';

const startsWith = (bytes: Uint8Array, at: number, ascii: string) =>
  utf8(ascii).every((byte, i) => bytes[at + i] === byte);

// Trust the bytes, never a client-sent content type: only these two can be stored and served.
export const photoType = (bytes: Uint8Array): PhotoType | null => {
  if (bytes.length > PHOTO_MAX_BYTES) {
    return null;
  }

  if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) {
    return 'image/jpeg';
  }

  return startsWith(bytes, 0, 'RIFF') && startsWith(bytes, 8, 'WEBP') ? 'image/webp' : null;
};

export const photoHash = (bytes: Uint8Array): string => bytesToHex(sha256(bytes));

export const photoUrl = (hash: string) => `/api/photos/${hash}`;

export type Photo = { base64: string; hash: string; url: string };

const encode = (canvas: HTMLCanvasElement, type: PhotoType) =>
  new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, type, PHOTO_QUALITY));

const base64Of = (blob: Blob) =>
  new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () =>
      resolve(String(reader.result).slice(String(reader.result).indexOf(',') + 1));
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(blob);
  });

/** Redraws the picked image on a canvas, which drops EXIF (GPS included), and shrinks it to 1280 px. */
export const preparePhoto = async (file: File): Promise<Photo> => {
  const bitmap = await createImageBitmap(file);
  const scale = Math.min(1, PHOTO_EDGE / Math.max(bitmap.width, bitmap.height));
  const canvas = document.createElement('canvas');
  canvas.width = Math.round(bitmap.width * scale);
  canvas.height = Math.round(bitmap.height * scale);
  canvas.getContext('2d')?.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  bitmap.close();

  // Safari without WebP encoding hands back a PNG instead of failing.
  const webp = await encode(canvas, 'image/webp');
  const blob = webp?.type === 'image/webp' ? webp : await encode(canvas, 'image/jpeg');
  const bytes = blob ? new Uint8Array(await blob.arrayBuffer()) : new Uint8Array();

  if (!blob || !photoType(bytes)) {
    throw new Error(fbs('This photo could not be used. Try a smaller one.', 'Board: photo error'));
  }

  // The preview URL is revoked by its holder (pages/new.tsx, pages/board.tsx, SpendingTimeline) when the photo changes.
  // react-doctor-disable-next-line react-doctor/no-create-object-url-without-revoke
  return { base64: await base64Of(blob), hash: photoHash(bytes), url: URL.createObjectURL(blob) };
};
