import { readFileSync } from 'node:fs';
import { styleText } from 'node:util';
import { count, eq } from 'drizzle-orm';
import { seed } from 'drizzle-seed';
import * as v from 'valibot';
import { defineSeed } from 'void/seed';
import { DISASTER_ZONES } from '../../src/demo/scenario.ts';
import {
  joinPrefectures,
  parseJmaAtom,
  parseJmaQuakes,
  parseJmaTsunami,
  quakeList,
  SEVERITY,
  tsunamiList,
} from '../../src/news/feeds.ts';
import { zoneArea } from '../../src/relief/types.ts';
import { checkPost, parseArea, postId, postMessage } from '../../src/social/post.ts';
import { anpiMessage, checkAnpi, type AnpiFields } from '../../src/xrpl/anpi.ts';
import { conditionOf } from '../../src/xrpl/condition.ts';
import { utf8 } from '../../src/xrpl/hex.ts';
import {
  anpi,
  campaign,
  campaignLedger,
  campaignPayee,
  campaignUpdate,
  news,
  post,
  rlusdFlow,
  user,
} from '../schema.ts';
import { createSeedAuth } from './auth.ts';
import {
  ANPI_SEED,
  anpiReports,
  campaigns,
  DRILL_POSTS,
  DRILL_SEED,
  drillNotes,
  drillWallet,
  drillWindow,
  posts,
  RESIDENTS,
  residentNotes,
  residentWallet,
  residentWindow,
  rlusdDemo,
  sonaeIds,
  users,
  walletNames,
} from './data.ts';
import { assertTestnet, loadSeedKeys } from './wallets.ts';

const fixture = (name: string) =>
  readFileSync(new URL(`../../src/news/__tests__/fixtures/${name}`, import.meta.url), 'utf8');

// Untyped by schema on purpose: drizzle-seed only accepts a db without relations. Inserts name their tables.
export default defineSeed(async (context) => {
  if (context.dialect !== 'sqlite') {
    throw new Error('xrpeco seeds a local D1 (SQLite) database.');
  }

  const { db } = context;

  assertTestnet();

  console.log(styleText('bold', '› Seeding database...'));

  const keys = loadSeedKeys(walletNames, sonaeIds);
  const now = Math.floor(Date.now() / 1000);

  const sign = (name: string, message: (address: string) => string) => {
    const wallet = keys.wallet(name);
    const m = message(wallet.address);
    const report = { k: wallet.publicKey, m, s: wallet.signMessage(utf8(m)) };

    wallet.destroy();

    return report;
  };

  const signAnpi = (name: string, fields: Omit<AnpiFields, 'address'>) => {
    const report = sign(name, (address) => anpiMessage({ ...fields, address }));
    const checked = checkAnpi(report, now);

    if (!checked) {
      throw new Error(`Seed anpi report for ${name} does not verify.`);
    }

    return {
      address: checked.address,
      at: checked.at,
      message: report.m,
      note: checked.note,
      publicKey: report.k,
      signature: report.s,
      status: checked.status,
    };
  };

  const auth = createSeedAuth(db);
  const owners = new Map<string, string>();

  for (const data of users) {
    const { user } = await auth.api.createUser({ body: data });

    owners.set(data.data.username, user.id);
  }

  for (const box of campaigns) {
    const sonae = box.kind === 'SONAE' ? conditionOf(keys.preimage(box.id)) : null;

    await db.insert(campaign).values({
      account: keys.address(box.id),
      condition: sonae?.condition ?? null,
      createdAt: box.createdAt,
      deadline: box.deadline,
      description: box.description,
      fulfillment: sonae?.fulfillment ?? null,
      goalDrops: box.goalXrp * 1_000_000,
      id: box.id,
      kind: box.kind,
      lat: box.lat,
      lng: box.lng,
      ownerId: owners.get(box.owner)!,
      place: box.place,
      prefecture: box.prefecture,
      beneficiary: box.beneficiary,
      title: box.title,
    });

    for (const payee of box.payees) {
      await db
        .insert(campaignPayee)
        .values({ address: keys.address(payee.wallet), campaignId: box.id, label: payee.label });
    }

    for (const [index, update] of box.updates.entries()) {
      await db.insert(campaignUpdate).values({
        body: update.body,
        campaignId: box.id,
        createdAt: update.at,
        id: `${box.id}-${index + 1}`,
      });
    }
  }

  // Synthetic RLUSD rows for one box (see rlusdDemo): ledger numbers are fake too, below any real one.
  await db.insert(rlusdFlow).values(
    rlusdDemo.gifts.map((gift, index) => ({
      campaignId: rlusdDemo.box,
      counterparty: keys.address(gift.from),
      closedAt: new Date(`${gift.time}+09:00`).getTime(),
      direction: 'in' as const,
      hash: rlusdDemo.hash(index),
      id: `${rlusdDemo.box}:${rlusdDemo.hash(index)}:rlusd`,
      ledger: index + 1,
      message: gift.message,
      micro: gift.micro,
    })),
  );

  await db.insert(campaignLedger).values({
    checkedAt: Date.now(),
    id: rlusdDemo.box,
    indexedLedger: rlusdDemo.gifts.length,
    rlusdGifts: rlusdDemo.gifts.length,
    rlusdMicro: rlusdDemo.gifts.reduce((sum, gift) => sum + gift.micro, 0),
  });

  for (const entry of posts) {
    const report = sign(entry.wallet, (address) => postMessage({ ...entry, address, photo: '' }));
    const fields = checkPost(report, now);

    if (!fields) {
      throw new Error(`Seed post by ${entry.wallet} does not verify.`);
    }

    const area = parseArea(fields.area);

    await db.insert(post).values({
      address: fields.address,
      at: fields.at,
      body: fields.body,
      createdAt: new Date(fields.at * 1000),
      id: postId(report.s),
      kind: fields.kind,
      lat: area?.lat ?? null,
      lng: area?.lng ?? null,
      message: report.m,
      prefecture: entry.prefecture,
      publicKey: report.k,
      signature: report.s,
    });
  }

  for (const { wallet, ...fields } of anpiReports) {
    await db.insert(anpi).values(signAnpi(wallet, fields));
  }

  // drizzle-seed picks each resident's status, note and time (same ANPI_SEED, same picks); every row is then
  // re-signed by that resident's own wallet so it verifies like a real report.
  await seed(db, { anpi }, { count: RESIDENTS, seed: ANPI_SEED }).refine((f) => ({
    anpi: {
      columns: {
        address: f.string({ isUnique: true }),
        at: f.int({ maxValue: residentWindow.to, minValue: residentWindow.from }),
        message: f.default({ defaultValue: '' }),
        note: f.valuesFromArray({ values: residentNotes }),
        publicKey: f.default({ defaultValue: '' }),
        signature: f.default({ defaultValue: '' }),
        status: f.weightedRandom([
          { value: f.valuesFromArray({ values: ['SAFE'] }), weight: 0.6 },
          { value: f.valuesFromArray({ values: ['EVACUATED'] }), weight: 0.3 },
          { value: f.valuesFromArray({ values: ['NEED_HELP'] }), weight: 0.1 },
        ]),
      },
    },
  }));

  const drafts = await db.select().from(anpi).where(eq(anpi.message, '')).orderBy(anpi.address);

  for (const [index, draft] of drafts.entries()) {
    await db
      .update(anpi)
      .set(signAnpi(residentWallet(index), draft))
      .where(eq(anpi.address, draft.address));
  }

  // The /relief drill: per zone, exactly DRILL_POSTS geolocated posts.
  for (const [zoneIndex, zone] of DISASTER_ZONES.entries()) {
    await seed(
      db,
      { post },
      { count: DRILL_POSTS.get(zone.id) ?? 0, seed: DRILL_SEED + zoneIndex },
    ).refine((f) => ({
      post: {
        columns: {
          address: f.default({ defaultValue: '' }),
          at: f.int({ maxValue: drillWindow.to, minValue: drillWindow.from }),
          body: f.valuesFromArray({ values: drillNotes }),
          createdAt: f.default({ defaultValue: new Date(0) }),
          id: f.string({ isUnique: true }),
          kind: f.weightedRandom([
            { value: f.valuesFromArray({ values: ['NEED'] }), weight: 0.6 },
            { value: f.valuesFromArray({ values: ['INFO'] }), weight: 0.3 },
            { value: f.valuesFromArray({ values: ['SAFE'] }), weight: 0.1 },
          ]),
          lat: f.default({ defaultValue: 0 }),
          lng: f.default({ defaultValue: 0 }),
          message: f.default({ defaultValue: '' }),
          photo: f.default({ defaultValue: null }),
          prefecture: f.default({ defaultValue: '東京都' }),
          publicKey: f.default({ defaultValue: '' }),
          signature: f.default({ defaultValue: '' }),
        },
      },
    }));

    const drillDrafts = await db.select().from(post).where(eq(post.message, '')).orderBy(post.id);

    for (const [index, draft] of drillDrafts.entries()) {
      const entry = { ...draft, area: zoneArea(zone), prefecture: '東京都' as const };

      const report = sign(drillWallet(zone.id, index), (address) =>
        postMessage({ ...entry, address, photo: '' }),
      );

      const fields = checkPost(report, now);

      if (!fields) {
        throw new Error(`Drill post ${index + 1} in ${zone.id} does not verify.`);
      }

      await db
        .update(post)
        .set({
          address: fields.address,
          createdAt: new Date(fields.at * 1000),
          id: postId(report.s),
          lat: parseArea(fields.area)?.lat ?? null,
          lng: parseArea(fields.area)?.lng ?? null,
          message: report.m,
          publicKey: report.k,
          signature: report.s,
        })
        .where(eq(post.id, draft.id));
    }
  }

  // Real JMA feed samples, parsed the way crons/_news.ts does. Critical ones count as already pushed.
  const items = [
    ...parseJmaAtom(fixture('extra.xml')),
    ...parseJmaAtom(fixture('eqvol.xml')),
    ...parseJmaQuakes(v.parse(quakeList, JSON.parse(fixture('quake.json')))),
    ...parseJmaTsunami(v.parse(tsunamiList, JSON.parse(fixture('tsunami.json')))),
  ];

  for (const item of items) {
    await db.insert(news).values({
      ...item,
      notifiedAt: item.severity >= SEVERITY.critical ? item.publishedAt : null,
      prefectures: joinPrefectures(item.prefectures),
    });
  }

  for (const [name, table] of Object.entries({
    anpi,
    campaign,
    campaign_payee: campaignPayee,
    campaign_update: campaignUpdate,
    news,
    post,
    user,
  })) {
    const [{ rows }] = await db.select({ rows: count() }).from(table);

    console.log(`  ${name}: ${rows}`);
  }

  console.log(styleText(['green', 'bold'], '✓ Done.'));
});
