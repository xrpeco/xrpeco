import { renderSVG } from 'uqr';
import { ECO_PATH } from './EcoMark.tsx';

// uqr's default pixel size; the injected geometry below is in the same units as its viewBox.
const PIXEL_SIZE = 10;
// Share of the code's width the white tile covers. 0.18 leaves the alignment patterns clear on small versions.
const BRAND_RATIO = 0.18;
// EcoMark's viewBox: `14 14 132 132`.
const ECO_VIEW_SIZE = 132;
const ECO_VIEW_ORIGIN = 14;

/**
 * A QR code as SVG markup: uqr's own rendering, plus the 回 mark on a white tile at the centre when `brand`.
 *
 * A branded code uses error correction H: 30% of the symbol can be lost and still decode, which covers the tile many
 * times over, so a scanner that cannot see the modules underneath still reads the code. The plain form keeps uqr's
 * default level (L), because every existing caller renders at small sizes where a bigger symbol hurts.
 */
export const qrSvg = (text: string, { brand = false }: { brand?: boolean } = {}) => {
  let width = 0;
  const svg = renderSVG(text, {
    border: 2,
    ecc: brand ? 'H' : 'L',
    onEncoded: (result) => {
      width = result.size * PIXEL_SIZE;
    },
  });

  if (!brand || width === 0) {
    return svg;
  }

  const tile = width * BRAND_RATIO;
  // The white tile is the outer square; the mark sits `pad` inside it on all four sides, so the gaps are equal.
  const pad = tile * 0.12;
  const left = (width - tile) / 2;
  const scale = (tile - pad * 2) / ECO_VIEW_SIZE;
  // The mark's viewBox starts at 14, so its content shifts by that much at this scale.
  const translate = left + pad - ECO_VIEW_ORIGIN * scale;
  const overlay =
    `<rect fill="white" height="${tile}" rx="${tile * 0.22}" width="${tile}" x="${left}" y="${left}"/>` +
    `<g transform="translate(${translate} ${translate}) scale(${scale})">` +
    `<path d="${ECO_PATH}" fill="#0f141d" fill-rule="evenodd"/></g>`;

  return svg.replace('</svg>', `${overlay}</svg>`);
};
