import * as v from 'valibot';
import { defineHandler } from 'void';
import { and, db, eq, gte, isNotNull, sql } from 'void/db';
import { env } from 'void/env';
import { bytesToHex, sha256 } from 'xrp-dev/crypto';
import { campaign, type CampaignKind, ledgerFlow, rlusdFlow } from '../../db/schema.ts';
import { emptyStampStates, hanko, readHankoTx, stampStatesOf } from '../../src/hanko/hanko.ts';
import { reportedBox } from '../../src/hanko/reported.ts';
import { type Seal, sealOf } from '../../src/hanko/seal.ts';
import { pinJsonToIpfs } from '../../src/lib/ipfs.ts';
import { readCredential } from '../../src/xrpl/credential.ts';
import {
  type HankoStampState,
  hankoStampMetadata,
  hankoStampUri,
  type StampCurrencyTotals,
} from '../../src/xrpl/hankoNft.ts';
import { siteOrigin } from '../../src/xrpl/issuerDid.ts';
import { formatXrp } from '../../src/xrpl/network.ts';
import { formatMicro, rlusdIssuer } from '../../src/xrpl/rlusd.ts';
import { classicAddress } from '../../src/xrpl/schemas.ts';
import { historyClient } from '../../src/xrpl/serverClient.ts';
import { verifierAddress } from '../../src/xrpl/verifier.ts';

const ECO_PATH =
  'M26 14H134A12 12 0 0 1 146 26V134A12 12 0 0 1 134 146H26A12 12 0 0 1 14 134V26A12 12 0 0 1 26 14ZM64 26H77L68 41H55ZM26 41H134V134H107V126H125V50H35V134H26ZM46 60H114V120H46ZM55 69V111H105V69ZM63 77H97V103H63ZM71 85V95H89V85Z';

const PAPER = '#fbf5e6';
const PAPER_EDGE = '#f3e9d2';
const INK = '#1c1917';
const SHU = '#b91c1c';
const GOLD = '#c9a23f';

const boxId = v.pipe(v.string(), v.trim(), v.minLength(1), v.maxLength(128));

export const getQuery = v.object({
  address: classicAddress,
  box: boxId,
  format: v.optional(v.picklist(['json', 'svg']), 'json'),
  // State tag carried in the on-chain NFToken URI to mark ledger changes; never trusted for metadata.
  s: v.optional(v.pipe(v.string(), v.maxLength(160))),
});

export const postBody = v.object({ address: classicAddress, box: boxId });

const escapeXml = (text: string) =>
  text
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');

const renderRim = (
  outline: Seal['outline'],
  size: number,
  attrs: { fill: string; stroke: string; strokeDasharray?: string; strokeWidth: number },
) => {
  const dash = attrs.strokeDasharray ? ` stroke-dasharray="${attrs.strokeDasharray}"` : '';

  return outline === 'round'
    ? `<circle r="${size}" fill="${attrs.fill}" stroke="${attrs.stroke}" stroke-width="${attrs.strokeWidth}"${dash}/>`
    : `<rect x="${-size}" y="${-size}" width="${size * 2}" height="${size * 2}" rx="${outline === 'rounded' ? size * 0.35 : size * 0.06}" fill="${attrs.fill}" stroke="${attrs.stroke}" stroke-width="${attrs.strokeWidth}"${dash}/>`;
};

const renderSealSvg = (seal: Seal) => {
  const [ink, ground] = seal.inverse ? [PAPER, SHU] : [SHU, 'none'];
  const outer = seal.border === 'thick' ? 9 : 5;
  const parts = [renderRim(seal.outline, 58, { fill: ground, stroke: SHU, strokeWidth: outer })];

  if (seal.border === 'double') {
    parts.push(renderRim(seal.outline, 49, { fill: 'none', stroke: ink, strokeWidth: 2 }));
  }

  if (seal.pattern === 'ring') {
    parts.push(
      renderRim(seal.outline, 40, {
        fill: 'none',
        stroke: ink,
        strokeDasharray: '3 4',
        strokeWidth: 1.5,
      }),
    );
  } else if (seal.pattern === 'dots') {
    for (const x of [-34, 34]) {
      for (const y of [-34, 34]) {
        parts.push(`<circle cx="${x}" cy="${y}" r="3.5" fill="${ink}"/>`);
      }
    }
  } else if (seal.pattern === 'eco') {
    parts.push(
      `<path d="${ECO_PATH}" fill="${ink}" fill-rule="evenodd" opacity="0.2" transform="scale(0.55) translate(-80 -80)"/>`,
    );
  }

  parts.push(
    `<text dominant-baseline="central" fill="${ink}" font-family="'Hiragino Mincho ProN','Yu Mincho','Noto Serif JP',serif" font-size="62" font-weight="700" text-anchor="middle">${escapeXml(seal.glyph)}</text>`,
  );

  return parts.join('');
};

const formatPair = ({ drops, micro }: Pick<StampCurrencyTotals, 'drops' | 'micro'>) => {
  const parts: Array<string> = [];

  if (drops > 0n) {
    parts.push(`${formatXrp(drops)} XRP`);
  }

  if (micro > 0n) {
    parts.push(`${formatMicro(micro)} RLUSD`);
  }

  return parts.length > 0 ? parts.join(' / ') : '0 XRP';
};

const renderStampSvg = ({
  address,
  box,
  state,
}: {
  address: string;
  box: { id: string; kind: CampaignKind; prefecture: string | null; title: string };
  state: HankoStampState;
}) => {
  const seal = sealOf(box.id, box.title);
  const short = `${address.slice(0, 6)}…${address.slice(-4)}`;
  const lines: Array<string> = [];

  if (state.arrived.count > 0) {
    lines.push(`到着済 ${state.arrived.count}件 · ${formatPair(state.arrived)}`);
  }

  if (state.held.count > 0) {
    lines.push(`預かり中 ${state.held.count}件 · ${formatPair(state.held)}`);
  }

  if (state.released.count > 0) {
    lines.push(`箱へ送金済 ${state.released.count}件 · ${formatPair(state.released)}`);
  }

  if (state.returned.count > 0) {
    lines.push(`返還済 ${state.returned.count}件 · ${formatPair(state.returned)}`);
  }

  if (lines.length === 0) {
    lines.push('記録なし');
  }

  const statusRows = lines
    .slice(0, 3)
    .map(
      (line, idx) =>
        `<text x="38" y="${462 + idx * 24}" fill="${INK}" font-family="sans-serif" font-size="13">${escapeXml(line)}</text>`,
    )
    .join('\n  ');

  const topRight = box.prefecture ? `奉納　${box.prefecture}` : '奉納';

  return `<?xml version="1.0" encoding="UTF-8"?>
<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 400 600" width="400" height="600" role="img" aria-label="xrpeco 御朱印 · ${escapeXml(box.title)}">
  <defs>
    <linearGradient id="washi" x1="0" y1="0" x2="1" y2="1">
      <stop offset="0%" stop-color="${PAPER}"/>
      <stop offset="100%" stop-color="${PAPER_EDGE}"/>
    </linearGradient>
  </defs>
  <rect width="400" height="600" rx="14" fill="url(#washi)"/>
  <rect x="18" y="18" width="364" height="564" rx="8" fill="none" stroke="${SHU}" stroke-opacity="0.3" stroke-width="1.5"/>
  <rect x="24" y="24" width="352" height="552" rx="6" fill="none" stroke="${GOLD}" stroke-opacity="0.35" stroke-width="1"/>
  <text x="352" y="48" fill="${INK}" font-family="'Hiragino Mincho ProN','Yu Mincho','Noto Serif JP',serif" font-size="15" letter-spacing="4" style="writing-mode:vertical-rl">${escapeXml(topRight)}</text>
  <g opacity="0.9" transform="translate(200 220) rotate(${seal.rotate})">
    ${renderSealSvg(seal)}
  </g>
  <text x="200" y="346" fill="${INK}" font-family="'Hiragino Mincho ProN','Yu Mincho','Noto Serif JP',serif" font-size="22" font-weight="700" text-anchor="middle">${escapeXml(box.title.slice(0, 18))}</text>
  <text x="200" y="374" fill="${SHU}" font-family="ui-monospace,monospace" font-size="11" letter-spacing="1.5" text-anchor="middle">xrpeco · 御朱印 · XLS-46 DYNAMIC NFT</text>
  <rect x="28" y="400" width="344" height="164" rx="8" fill="#ffffff" fill-opacity="0.65" stroke="${GOLD}" stroke-opacity="0.45"/>
  <text x="38" y="426" fill="${INK}" font-family="ui-monospace,monospace" font-size="12">${escapeXml(short)}</text>
  ${state.reported ? `<text x="362" y="426" fill="#15803d" font-family="sans-serif" font-size="11" font-weight="700" text-anchor="end">報告確認済</text>` : ''}
  <line x1="38" y1="438" x2="362" y2="438" stroke="${GOLD}" stroke-opacity="0.35"/>
  ${statusRows}
  <text x="38" y="548" fill="#57534e" font-family="ui-monospace,monospace" font-size="10">Verified on the public XRP Ledger</text>
</svg>`;
};

type BoxRecord = {
  account: string;
  createdAt: Date;
  id: string;
  kind: CampaignKind;
  prefecture: string | null;
  title: string;
};

// Recompute stamp state from D1 (`ledger_flow` + `rlusd_flow`) when the live ledger RPC is unavailable; never trusts query params.
const resolveStampFromD1 = async (address: string, box: BoxRecord) => {
  const openedAt = box.createdAt.getTime();

  const [[xrpRow], [rlusdRow]] = await Promise.all([
    db
      .select({
        count: sql<number>`count(*)`,
        drops: sql<string>`coalesce(sum(${ledgerFlow.drops}), 0)`,
      })
      .from(ledgerFlow)
      .where(
        and(
          eq(ledgerFlow.campaignId, box.id),
          eq(ledgerFlow.direction, 'in'),
          eq(ledgerFlow.counterparty, address),
          gte(ledgerFlow.drops, 1),
          isNotNull(ledgerFlow.closedAt),
          gte(ledgerFlow.closedAt, openedAt),
        ),
      ),
    db
      .select({
        count: sql<number>`count(*)`,
        micro: sql<string>`coalesce(sum(${rlusdFlow.micro}), 0)`,
      })
      .from(rlusdFlow)
      .where(
        and(
          eq(rlusdFlow.campaignId, box.id),
          eq(rlusdFlow.direction, 'in'),
          eq(rlusdFlow.counterparty, address),
          gte(rlusdFlow.micro, 1),
          isNotNull(rlusdFlow.closedAt),
          gte(rlusdFlow.closedAt, openedAt),
        ),
      ),
  ]);

  const states = emptyStampStates();
  states.arrived = {
    count: Number(xrpRow?.count ?? 0) + Number(rlusdRow?.count ?? 0),
    drops: BigInt(xrpRow?.drops ?? '0'),
    micro: BigInt(rlusdRow?.micro ?? '0'),
  };

  return states;
};

// Anyone can count the stamp again: the newest ledger of the history read, and the gifts it counted.
const countedRange = (
  entries: Awaited<ReturnType<typeof readHankoTx>>,
  hashes: ReadonlyArray<string>,
) => ({
  giftsDigest: bytesToHex(
    sha256(new TextEncoder().encode(hashes.toSorted().join('\n'))),
  ).toLowerCase(),
  lastLedgerIndex: entries.reduce(
    (last, entry) =>
      Math.max(last, entry.ledger_index ?? (entry.tx_json ?? entry.tx)?.ledger_index ?? 0),
    0,
  ),
});

// The donor's live ledger history (XRP payments, RLUSD payments, and SONAE escrows); never query parameters. A history
// too long to read whole throws, so the stamp comes from the D1 index instead of from its newest part.
const readStampFromLedger = async (address: string, box: BoxRecord) => {
  const entries = await readHankoTx(historyClient(env.XRPL_NETWORK), address, true);
  const [stamp] = hanko(address, entries, [box], {
    rlusdIssuer: rlusdIssuer(env.XRPL_NETWORK),
  });

  return {
    given: stamp !== undefined,
    ledger: countedRange(entries, stamp?.cranes.map(({ hash }) => hash) ?? []),
    states: stamp ? stampStatesOf(stamp) : emptyStampStates(),
  };
};

// Falls back to D1 indexed flows if the RPC node is unreachable.
const resolveStampStates = async (address: string, box: BoxRecord) => {
  try {
    return { fromFallback: false, ...(await readStampFromLedger(address, box)) };
  } catch {
    const states = await resolveStampFromD1(address, box);

    return { fromFallback: true, ledger: undefined, states };
  }
};

const resolveReported = async (box: BoxRecord): Promise<boolean> => {
  const verifier = verifierAddress(env);

  if (verifier === null) {
    return false;
  }

  try {
    const client = historyClient(env.XRPL_NETWORK);
    const held = await readCredential(client, {
      issuer: verifier,
      kind: 'SENBAZURU',
      subject: box.account,
    });

    return reportedBox(box, held, verifier) !== null;
  } catch {
    return false;
  }
};

const findBox = async (id: string): Promise<BoxRecord | undefined> => {
  const [box] = await db
    .select({
      account: campaign.account,
      createdAt: campaign.createdAt,
      id: campaign.id,
      kind: campaign.kind,
      prefecture: campaign.prefecture,
      title: campaign.title,
    })
    .from(campaign)
    .where(eq(campaign.id, id))
    .limit(1);

  return box;
};

export const GET = defineHandler.withValidator({ query: getQuery })(async (c, { query }) => {
  let box: BoxRecord | undefined;

  try {
    box = await findBox(query.box);
  } catch {
    return c.json({ error: 'unavailable' }, 503);
  }

  if (!box) {
    return c.json({ error: 'not_found' }, 404);
  }

  let resolved: Awaited<ReturnType<typeof resolveStampStates>>;

  try {
    resolved = await resolveStampStates(query.address, box);
  } catch {
    return c.json({ error: 'unavailable' }, 503);
  }

  const reported = await resolveReported(box);
  const state: HankoStampState = { ...resolved.states, reported };
  const cacheControl = resolved.fromFallback
    ? 'no-store'
    : 'public, max-age=300, stale-while-revalidate=3600';

  if (query.format === 'svg') {
    const svg = renderStampSvg({ address: query.address, box, state });

    return new Response(svg, {
      headers: {
        'cache-control': cacheControl,
        'content-type': 'image/svg+xml; charset=utf-8',
      },
    });
  }

  const metadata = hankoStampMetadata({
    address: query.address,
    box,
    ledger: resolved.ledger,
    origin: siteOrigin(env.AUTH_ORIGINS, c.req.url),
    state,
  });

  return Response.json(metadata, { headers: { 'cache-control': cacheControl } });
});

// Asked before minting or updating a stamp. The server counts the state from the ledger itself and pins only that,
// never content the client sent, and never a D1 copy: the pin outlives the request. So no signature is needed: a pin
// exists only for a real (giver, box, state), the KV cache answers the same content again without a pin, and the caps
// (per address, per deploy, RATE_STRICT) bound the rest. When it cannot pin (no Pinata key, a cap reached, Pinata
// down), the answer is the stamp URL on the site origin instead.
export const POST = defineHandler.withValidator({ body: postBody })(async (c, { body }) => {
  const box = await findBox(body.box);

  if (!box) {
    return c.json({ error: 'not_found' }, 404);
  }

  let counted: Awaited<ReturnType<typeof readStampFromLedger>>;

  try {
    counted = await readStampFromLedger(body.address, box);
  } catch {
    return c.json({ error: 'ledger_unavailable' }, 503);
  }

  if (!counted.given) {
    return c.json({ error: 'no_gifts' }, 409);
  }

  const state: HankoStampState = { ...counted.states, reported: await resolveReported(box) };
  // A stamp outlives the host it was made on, so it names the site's own origin (the first of AUTH_ORIGINS), never the
  // host this request came in on. Unset (local dev), the request origin is the site, as for passkeys.
  const origin = siteOrigin(env.AUTH_ORIGINS, c.req.url);
  const svg = renderStampSvg({ address: body.address, box, state });
  const pinned = await pinJsonToIpfs({
    by: body.address,
    content: {
      ...hankoStampMetadata({ address: body.address, box, ledger: counted.ledger, origin, state }),
      image: `data:image/svg+xml,${encodeURIComponent(svg)}`,
    },
    name: `xrp-eco-hanko-${box.id.slice(0, 16)}-${body.address.slice(0, 8)}`,
  });

  return c.json(
    pinned
      ? { cid: pinned.cid, uri: pinned.uri }
      : { cid: null, uri: hankoStampUri(origin, body.address, box.id, state) },
  );
});
