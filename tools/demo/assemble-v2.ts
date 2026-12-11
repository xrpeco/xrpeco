// Documentary-style demo video builder for xrpeco (JA & EN): 15 beats, each as long as its narration.
// Writes demo-v2.{ja,en}.mp4 + .srt; --style v3 writes demo-v3.{ja,en}.mp4 (the submitted video, docs/media/demo.*.mp4):
// the same narration over full-frame app screens with captions, keeping only the opening and closing cards.
// Usage: vpx tools/demo/assemble-v2.ts --lang ja|en [--style v3]
/* eslint-disable no-console -- CLI video build tool */
import { execFileSync, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, renameSync, statSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { chromium } from 'playwright';
import { ECO_PATH } from '../../src/ui/EcoMark.tsx';
import { wafuOutroHtml } from './wafu.ts';

type Lang = 'en' | 'ja';

const { values: args } = parseArgs({
  options: { lang: { default: 'ja', type: 'string' }, style: { default: 'v2', type: 'string' } },
});

const lang: Lang = args.lang === 'en' ? 'en' : 'ja';
const W = 1920;
const H = 1080;
const OUT_DIR = 'tools/demo/out';
const V3 = args.style === 'v3';
const STYLE = V3 ? 'v3' : 'v2';
const WORK_DIR = `${OUT_DIR}/${STYLE}-work-${lang}`;
const TTS_CACHE = `${OUT_DIR}/.tts`;

// Minimal rate stretch (-3% JA / -2% EN) with native +0Hz pitch and no EQ or silenceremove;
// pacing comes from short clauses and breath pauses.
const VOICE = lang === 'ja' ? 'ja-JP-NanamiNeural' : 'en-US-AndrewMultilingualNeural';
const VOICE_RATE = lang === 'ja' ? '-3%' : '-2%';

mkdirSync(WORK_DIR, { recursive: true });
mkdirSync(TTS_CACHE, { recursive: true });

const ECO_SVG = `<svg viewBox="14 14 132 132" xmlns="http://www.w3.org/2000/svg"><path d="${ECO_PATH}" fill="currentColor" fill-rule="evenodd"/></svg>`;

type BeatSpec = {
  actTag: string;
  badge: string;
  clip?: { end?: number; file: string; start?: number };
  id: string;
  kind: 'card-closing' | 'card-offline' | 'card-open' | 'card-repeat' | 'live';
  lowerThirdSub: string;
  lowerThirdTitle: string;
  narration: string;
  pills: Array<string>;
};

const beatsJa = (): ReadonlyArray<BeatSpec> => [
  {
    actTag: '01 · ORIGIN & FOUR LAYERS',
    badge: '回向（えこう） × XRP Ledger',
    id: '01-open',
    kind: 'card-open',
    lowerThirdSub: '資格・条件付き給付・多層支援・期限返還の 4 層を、公開台帳の仕組みで実装',
    lowerThirdTitle: '善意を手元にとどめず、必要な人へ巡らせる',
    narration:
      '善意を手元にとどめず、必要な人へ巡らせる。それが回向です。災害の現場では、支援が資格、通信、透明性の三つの壁で止まります。xrpeco は、この壁を XRP Ledger の四つの層で越えます。',
    pills: ['4-Layer Architecture', 'XLS-85 Escrow', 'Open Verification'],
  },
  {
    actTag: '02 · ALERTS & SHELTERS',
    badge: '発災直後 · 防災速報と避難所マップ',
    clip: { end: 21.7, file: `${OUT_DIR}/film34/02-alerts.mp4`, start: 2.7 },
    id: '02-alerts',
    kind: 'live',
    lowerThirdSub: '気象庁の警報と地震情報を Web Push 通知 ／ 最寄り避難所を地図表示',
    lowerThirdTitle: '発災の瞬間、警報と避難先をいち早く届ける',
    narration:
      '発災直後、気象庁の警報や地震情報をウェブプッシュで届けます。地図を開けば、最寄りの避難所もすぐ確かめられます。',
    pills: ['Web Push Alerts', 'JMA Feed', 'Shelter Map', 'PWA'],
  },
  {
    actTag: '03 · OFFLINE SAFETY CHECK',
    badge: '安否確認 · 圏外でもパスキー署名と QR 中継',
    clip: { end: 33.0, file: `${OUT_DIR}/film41a/01-anpi.mp4`, start: 18.6 },
    id: '03-anpi',
    kind: 'live',
    lowerThirdSub:
      '「無事」「避難済み」をワンタップでパスキー署名 ／ 圏外でも、書き換えれば署名で分かる QR を中継',
    lowerThirdTitle: '電波がなくても、署名済みの安否を QR で託せる',
    narration:
      '安否確認はワンタップでパスキー署名。圏外でも QR で人に託せて、書き換えは署名で分かります。',
    pills: ['Passkey PRF', 'Offline QR Relay', 'Tamper-Evident'],
  },
  {
    actTag: '04 · LAYER 1 · VERIFIED ELIGIBILITY',
    badge: 'Layer 1 · 受給資格の検証 · 法令の判定と AI の重さの段階',
    clip: { end: 37.6, file: `${OUT_DIR}/film43/01-eligibility.mp4`, start: 5.0 },
    id: '04-statute',
    kind: 'live',
    lowerThirdSub:
      '施行令をコード化して区を判定 ／ AI が区ごとに壊れた家を数え、公開の式で出した段階（0〜3）が国際支援基金の額だけを上限 50 万円で決める。記録のハッシュは給付のメモに残る',
    lowerThirdTitle: '対象と法定の額は法律で決め、AI の段階は国際支援基金の額だけを決める',
    narration:
      '第一層は受給資格の検証。対象の区は、施行令をコード化した規則が決めます。AI が被害の報告から壊れた家を区ごとに数え、公開の式で出した重さの段階が、国際支援基金の額だけを上限つきで決めます。',
    pills: ['Layer 1', '災害救助法・支援法', 'AI Severity Tier'],
  },
  {
    actTag: '05 · LAYER 1 · XLS-70 CREDENTIAL',
    badge: 'Layer 1 · 受給資格の検証 · 台帳に資格を発行',
    clip: { file: `${OUT_DIR}/film34/01-credential.mp4`, start: 0.2 },
    id: '05-credential',
    kind: 'live',
    lowerThirdSub:
      '墨田区 世帯モデル A ／ 職員 2 人の承認で 3 つの鍵のうち 2 つが署名（手数料 30 drops）、住民番号はハッシュ照合のみ',
    lowerThirdTitle: '個人情報を書かず、口座ごとに 1 災害 1 回の資格を台帳へ発行',
    narration:
      '墨田区の世帯モデル A、七十八歳単身の例です。模擬自治体の職員二人が承認し、三つの鍵のうち二つの署名で資格を発行します。同じ口座へは二重に発行しません。住民番号はハッシュ照合のみで、個人情報は台帳に書きません。',
    pills: ['XLS-70 Credentials', '2-of-3 Multisig', 'tecDUPLICATE'],
  },
  {
    actTag: '06 · LAYERS 2–3 · LAYERED RLUSD ESCROWS',
    badge: 'Layers 2–3 · 条件付き給付と多層の支援団体',
    clip: { end: 19.7, file: `${OUT_DIR}/film36/01-escrow.mp4`, start: 0.8 },
    id: '06-escrow',
    kind: 'live',
    lowerThirdSub:
      '対象ルールに合う支援団体だけが自分の口座から RLUSD をロック ／ 画面の合計は法令の額、テストネットはその 1/10,000 をロック',
    lowerThirdTitle: 'ルールに合う支援団体ごとに、台帳へ RLUSD を確保',
    narration:
      '第二層と第三層では、公開ルールに合う支援団体だけが自分の口座から RLUSD をエスクローで確保します。この全壊世帯には法定分がロックされ、国際支援基金は対象外と表示されます。',
    pills: ['XLS-85 TokenEscrow', 'RLUSD', 'Multi-Donor', 'Tx CF0A9D4F…'],
  },
  {
    actTag: '06B · REPEAT-DISASTER TOP-UP (VOLUNTARY)',
    badge: '法律とは別の上乗せ給付 · 余震の資格と国際支援基金（台帳証拠）',
    id: '06b-repeat',
    kind: 'card-repeat',
    lowerThirdSub:
      '余震資格の重複は 2-of-3 署名でも tecDUPLICATE（97D4CABC…）で台帳が拒否 ／ 国際支援基金が法律の支給とは別に一律 10 万円を上乗せ（1A4D0566…）',
    lowerThirdTitle: '再度の災害には、国際支援基金が法律の支給とは別に一律 10 万円を上乗せ',
    narration:
      '余震には、別の種類の資格がもう一枚発行されます。両方の資格を持つ世帯へ、国際支援基金が法律の支給とは別に、一律十万円を上乗せします。',
    pills: ['Non-Statutory', 'tecDUPLICATE', 'Tx 1A4D0566…'],
  },
  {
    actTag: '07 · LAYER 2 · LEDGER REFUSAL',
    badge: 'Layer 2 · 条件付き給付 · 資格の無い請求を台帳が拒否',
    clip: { file: `${OUT_DIR}/film36/02-refusal.mp4`, start: 0.2 },
    id: '07a-refusal',
    kind: 'live',
    lowerThirdSub:
      '受け取りコードを持つ無資格のウォレット rf2Etd… の EscrowFinish C1A2ECC1… は tecNO_PERMISSION（手数料だけ引かれ、台帳に記録）',
    lowerThirdTitle: '資格の無い請求は、台帳そのものが拒否する',
    narration:
      '受け取りコードを持っていても、代理の資格が無いウォレットの請求は、台帳そのものが拒否します。拒否の記録は台帳に残り、誰でも確かめられます。',
    pills: ['DepositPreauth', 'tecNO_PERMISSION', 'Tx C1A2ECC1…'],
  },
  {
    actTag: '07 · LAYER 2 · ACCREDITED PROXY CLAIM',
    badge: 'Layer 2 · 条件付き給付 · スマホを持たない高齢者の代理受領',
    clip: { end: 23.5, file: `${OUT_DIR}/film36/03-claim.mp4`, start: 3.5 },
    id: '07-claim',
    kind: 'live',
    lowerThirdSub:
      '世帯モデル A の口座を DepositPreauth で保護 ／ ECO_DAIRI の代理人の EscrowFinish 9465F664…（tesSUCCESS）で 0.36 RLUSD が本人の口座へ',
    lowerThirdTitle: '資格を持つ代理人だけが、安全に受け取れる',
    narration:
      'スマホを持たない高齢者も取り残されません。資格を持つ認定代理人だけが代わりに受け取り、お金は本人の口座に届きます。',
    pills: ['ECO_DAIRI', 'DepositPreauth', 'tesSUCCESS', 'Tx 9465F664…'],
  },
  {
    actTag: '08 · LAYER 4 · EXPIRY & REVERSION',
    badge: 'Layer 4 · 期限と返還',
    clip: { end: 118.3, file: `${OUT_DIR}/film36/04-expiry.mp4`, start: 103.5 },
    id: '08-expiry',
    kind: 'live',
    lowerThirdSub:
      '期限の 19 秒後、EscrowCancel 49218537…（tesSUCCESS）が未請求の 0.36 RLUSD を国の口座へ戻した（Seq #241781）',
    lowerThirdTitle: '未請求の支援金は支援元へ戻り、次の世帯へ巡る',
    narration:
      '第四層は期限と返還です。期限を過ぎた未請求の支援金は、エスクロー・キャンセルで元の支援団体口座へ戻り、次の世帯への給付に回せます。',
    pills: ['Layer 4', 'EscrowCancel', 'tesSUCCESS', 'Tx 49218537…'],
  },
  {
    actTag: '08B · LAYER 4 · VISITOR SELF-RETURN',
    badge: 'Layer 4 · 期限と返還 · 閲覧者のパスキーのウォレットから EscrowCancel',
    clip: { end: 15.4, file: `${OUT_DIR}/film37/02-self-return.mp4`, start: 0.0 },
    id: '08b-return',
    kind: 'live',
    lowerThirdSub:
      'サーバーは署名せず、閲覧者口座 rKd3RQ… が EscrowCancel 7D4398B6…（tesSUCCESS）を送信し都道府県の共同基金へ返還',
    lowerThirdTitle: '期限切れエスクローを、閲覧者自身のウォレットで支援元へ返還',
    narration:
      '期限を過ぎたエスクローは、閲覧者のパスキーのウォレットからも返還できます。サーバーの鍵は使わず、閲覧者のウォレットが署名したエスクロー・キャンセルで、資金は都道府県の共同基金へ戻ります。',
    pills: ['Layer 4', 'EscrowCancel', 'tesSUCCESS', 'Tx 7D4398B6…'],
  },
  {
    actTag: '09 · OFFLINE PAYMENTS · TICKET × PAYCHAN',
    badge: '圏外決済 · 2 つの XRPL ネイティブ機能を併用',
    id: '09-offline-arch',
    kind: 'card-offline',
    lowerThirdSub:
      '不特定相手・代理請求は Ticket ／ 特定店舗の連続決済は PaymentChannel（店が閉鎖前に請求すれば二重払いなし）',
    lowerThirdTitle: '圏外でも支援を巡らせる、2 通りの決済設計',
    narration:
      '不特定の相手や代理の受け取りには、予約したチケットに署名し、QR で中継を託します。馴染みの店には前払いチャネルを開き、店が閉鎖前に請求する限り、二重払いなしに払えます。',
    pills: ['Ticket (1-to-Many)', 'PaymentChannel (Prepaid)', 'tfClose + SettleDelay'],
  },
  {
    actTag: '10 · INDEPENDENT VERIFY & DONOR FLOWS',
    badge: '独立検証 · Verify PASS・支援団体ごとの資金・/status 監査',
    clip: { file: `${OUT_DIR}/film41/03-verify.mp4`, start: 5.6 },
    id: '10-verify',
    kind: 'live',
    lowerThirdSub:
      '検証ボタンは公開ルールで再計算し API 経由の台帳記録と照合 ／ tools/audit.ts は台帳ノードから直接読み、API の応答と照合',
    lowerThirdTitle: '公開ルールで再計算し、台帳の記録と照合する',
    narration:
      '検証ボタンで公開ルールから再計算し、アプリ経由の台帳記録と照合します。tools/audit.ts は台帳ノードから直接読み、API の応答と照合します。支援団体ごとの預け・受け取り・返還の額も、台帳の給付から計算して表示します。',
    pills: ['Verify PASS', 'AI record PASS', 'Donor flows from the ledger', 'tools/audit.ts'],
  },
  {
    actTag: '11 · GLASS DONATION BOX',
    badge: '透明な募金箱 · 台帳の残高・千羽鶴・使い道の公開',
    clip: { end: 18.3, file: `${OUT_DIR}/film40/01-box.mp4`, start: 1.0 },
    id: '11-box',
    kind: 'live',
    lowerThirdSub:
      '募金箱の残高・千羽鶴（1 XRP 以上の寄付 1 件 = 1 羽）・支払先と主催者報告を台帳で公開 ／ 商品券は別口座で分離',
    lowerThirdTitle: '日常の募金箱も、集まった額と行き先をそのまま公開',
    narration:
      '被災地の募金箱も、残高と支払先を台帳から公開します。1 XRP 以上の寄付一件ごとに千羽鶴が一羽折られ、支払先と報告を誰でも追えます。地域の商品券は別口座で分離管理します。',
    pills: ['Glass Donation Box', 'Thousand Cranes', 'On-Ledger Payouts'],
  },
  {
    actTag: '12 · HONEST BOUNDARIES & CLOSING',
    badge: '台帳が保証する範囲と限界 · xrp.eco',
    id: '12-closing',
    kind: 'card-closing',
    lowerThirdSub: '台帳が強制する範囲と、自治体・アプリの運用に委ねられる境界を明示',
    lowerThirdTitle: '善意を巡らせる。台帳で確かめる。xrpeco（回向）',
    narration:
      'エスクローの期限と返還先、代理権限の遮断は台帳が強制します。罹災証明の正確さは自治体の運用に委ねられます。台帳の手数料は 0.00001 XRP から、利用料はゼロ。善意を巡らせる。台帳で確かめる。xrpeco。',
    pills: ['0.00001 XRP~ Fee', '0% Platform Fee', 'MIT Open Source'],
  },
];

const beatsEn = (): ReadonlyArray<BeatSpec> => [
  {
    actTag: '01 · ORIGIN & FOUR LAYERS',
    badge: 'Ekō (回向) × XRP Ledger',
    id: '01-open',
    kind: 'card-open',
    lowerThirdSub:
      'Four layers on native XRPL primitives: verified eligibility, programmable disbursement, layered donor flows, and expiry reversion',
    lowerThirdTitle: 'What reaches survivors — and what returns unclaimed',
    narration:
      'Ekō means turning goodwill outward so help keeps circulating to whoever needs it. Yet in major disasters, relief repeatedly stalls at three walls: unclear eligibility, broken mobile networks, and opaque fund flows. xrpeco tackles all three with native XRP Ledger primitives.',
    pills: ['4-Layer Architecture', 'XLS-85 Escrow', 'Open Verification'],
  },
  {
    actTag: '02 · ALERTS & SHELTERS',
    badge: 'Right After the Quake · Web Push Alerts & Shelter Map',
    clip: { end: 22.4, file: `${OUT_DIR}/film34-en/02-alerts.mp4`, start: 3.4 },
    id: '02-alerts',
    kind: 'live',
    lowerThirdSub:
      'Official JMA warnings and earthquake reports via Web Push, plus nearby shelters on a map',
    lowerThirdTitle: 'Deliver warnings and shelter maps in the critical minutes',
    narration:
      'Right after a quake, xrpeco pushes official Japan Meteorological Agency warnings over Web Push, and maps the closest evacuation shelters immediately.',
    pills: ['Web Push Alerts', 'JMA Feed', 'Shelter Map', 'PWA'],
  },
  {
    actTag: '03 · OFFLINE SAFETY CHECK',
    badge: 'Safety Check · Signed Offline QR Relay',
    clip: { end: 33.0, file: `${OUT_DIR}/film41a-en/01-anpi.mp4`, start: 16.5 },
    id: '03-anpi',
    kind: 'live',
    lowerThirdSub:
      'One-tap passkey-signed Safe / Evacuated status as a tamper-evident QR code that works offline',
    lowerThirdTitle: 'Report safety with one tap — even with zero signal',
    narration:
      'With one tap on Safe or Evacuated, residents sign their status using a device passkey. Even offline, anyone walking into coverage can relay the QR code, and any altered byte breaks the signature.',
    pills: ['Passkey PRF', 'Offline QR Relay', 'Tamper-Evident'],
  },
  {
    actTag: '04 · LAYER 1 · VERIFIED ELIGIBILITY',
    badge: 'Layer 1 · Verified eligibility · Statute rules & AI severity tier',
    clip: { end: 37.4, file: `${OUT_DIR}/film43-en/01-eligibility.mp4`, start: 8.0 },
    id: '04-statute',
    kind: 'live',
    lowerThirdSub:
      'Statute Cabinet Orders decide each ward; the AI counts damaged homes and a published formula scores each ward, whose tier (0–3) sizes only the international fund’s grant, capped at ¥500,000; the hash goes into each grant memo',
    lowerThirdTitle:
      'Statutes decide who and how much; the AI tier sizes only the international fund’s grant',
    narration:
      'Layer one is verified eligibility. Encoded relief statutes decide which wards qualify. An AI counts damaged homes in the reports and a published formula scores each ward; the tier sizes only the international fund’s grant, capped at 500,000 yen.',
    pills: ['Layer 1', 'Statute Rules', 'AI Severity Tier'],
  },
  {
    actTag: '05 · LAYER 1 · XLS-70 CREDENTIAL',
    badge: 'Layer 1 · Verified eligibility · XLS-70 credential on the ledger',
    clip: { file: `${OUT_DIR}/film34-en/01-credential.mp4`, start: 0.2 },
    id: '05-credential',
    kind: 'live',
    lowerThirdSub:
      'Sumida Household Model A; two staff approve, 2 of 3 keys sign (fee 30 drops); hash-only ID match',
    lowerThirdTitle:
      'One eligibility credential per account and disaster, no personal data on the ledger',
    narration:
      'Take Sumida Ward Household Model A, age seventy-eight, living alone. Her event-scoped XLS-70 credential is already on the ledger, so none is reissued. Two of the mock municipality’s three keys signed it, and her resident code is matched only by hash.',
    pills: ['XLS-70 Credentials', '2-of-3 Multisig', 'tecDUPLICATE'],
  },
  {
    actTag: '06 · LAYERS 2–3 · LAYERED RLUSD ESCROWS',
    badge: 'Layers 2–3 · Programmable disbursement & layered donor flows',
    clip: { end: 21.2, file: `${OUT_DIR}/film36-en/01-escrow.mp4`, start: 0.5 },
    id: '06-escrow',
    kind: 'live',
    lowerThirdSub:
      'Eligible funds lock RLUSD from their own accounts; on-screen totals are statutory amounts, testnet locks 1/10,000 of them',
    lowerThirdTitle: 'Each eligible donor locks its RLUSD share on-ledger',
    narration:
      'In layers two and three, each eligible fund locks its share from its own ledger account via XLS-85 RLUSD TokenEscrows. Each fund’s conditions are published, and every grant counts down on the ledger.',
    pills: ['XLS-85 TokenEscrow', 'RLUSD', 'Multi-Donor', 'Tx F93E03CE…'],
  },
  {
    actTag: '06B · REPEAT-DISASTER TOP-UP (VOLUNTARY)',
    badge: 'Non-Statutory Top-Up · Aftershock Credential & Ledger Proof',
    id: '06b-repeat',
    kind: 'card-repeat',
    lowerThirdSub:
      'Duplicate aftershock credential refused even with 2 of 3 signatures (tecDUPLICATE 97D4CABC…); voluntary 100,000-yen international fund top-up beyond the statutory aid, EscrowCreate 1A4D0566…',
    lowerThirdTitle: 'Repeat-disaster top-up: the international fund adds support beyond the law',
    narration:
      'An aftershock gets its own credential, and the ledger refuses a duplicate. Holding both, the household gets a voluntary 100,000-yen top-up escrow from the international fund, on top of the statutory aid.',
    pills: ['Non-Statutory', 'tecDUPLICATE', 'Tx 1A4D0566…'],
  },
  {
    actTag: '07 · LAYER 2 · LEDGER REFUSAL',
    badge: 'Layer 2 · Programmable disbursement · Claim refused without the credential',
    clip: { file: `${OUT_DIR}/film36-en/02-refusal.mp4`, start: 0.2 },
    id: '07a-refusal',
    kind: 'live',
    lowerThirdSub:
      'Wallet raZiKB… holds the right claim code; its EscrowFinish 5EC0795A… ends tecNO_PERMISSION, fee charged, on the ledger',
    lowerThirdTitle: 'Without the credential, the ledger itself refuses the claim',
    narration:
      'A wallet without the proxy credential sends the claim with the right code. The ledger itself refuses it, and the refusal stays on the public record.',
    pills: ['DepositPreauth', 'tecNO_PERMISSION', 'Tx 5EC0795A…'],
  },
  {
    actTag: '07 · LAYER 2 · ACCREDITED PROXY CLAIM',
    badge: 'Layer 2 · Programmable disbursement · Proxy claims for residents without phones',
    clip: { end: 25.0, file: `${OUT_DIR}/film36-en/03-claim.mp4`, start: 8.0 },
    id: '07-claim',
    kind: 'live',
    lowerThirdSub:
      'DepositPreauth guards Household Model A’s account; the ECO_DAIRI proxy’s EscrowFinish 9B5A71E3… (tesSUCCESS) pays 0.36 RLUSD into it',
    lowerThirdTitle: 'Ledger-enforced proxy claims for residents without phones',
    narration:
      'So residents without phones are not left behind: only a municipally accredited ECO_DAIRI proxy can claim for her, and the RLUSD lands in her own account.',
    pills: ['ECO_DAIRI', 'DepositPreauth', 'tesSUCCESS', 'Tx 9B5A71E3…'],
  },
  {
    actTag: '08 · LAYER 4 · EXPIRY & REVERSION',
    badge: 'Layer 4 · Expiry and reversion',
    clip: { end: 113.0, file: `${OUT_DIR}/film36-en/04-expiry.mp4`, start: 99.0 },
    id: '08-expiry',
    kind: 'live',
    lowerThirdSub:
      '13 s past its CancelAfter, EscrowCancel F067CA84… (tesSUCCESS) returned the unclaimed 0.36 RLUSD to the national fund (Seq #241784)',
    lowerThirdTitle: 'Unclaimed relief returns to donors to circulate to the next family',
    narration:
      'Layer four is expiry and reversion. Past the deadline, EscrowFinish fails, and EscrowCancel sends unclaimed RLUSD strictly back to the donor, free to fund the next household.',
    pills: ['Layer 4', 'EscrowCancel', 'tesSUCCESS', 'Tx F067CA84…'],
  },
  {
    actTag: '08B · LAYER 4 · VISITOR SELF-RETURN',
    badge: 'Layer 4 · Expiry and reversion · Visitor passkey EscrowCancel',
    clip: { file: `${OUT_DIR}/film37-en/02-self-return.mp4`, start: 0.2 },
    id: '08b-return',
    kind: 'live',
    lowerThirdSub:
      'Server signs nothing: visitor rDDNtB… submits EscrowCancel 8D3AD56A… (tesSUCCESS); funds return strictly to the prefectures’ mutual fund',
    lowerThirdTitle: 'Any visitor returns an expired grant from their own passkey wallet',
    narration:
      'Here, a visitor returns an expired grant with their own passkey wallet. Our server signs nothing here: its keeper waits a minute, so anyone can send EscrowCancel, returning RLUSD straight to the prefectures’ mutual fund.',
    pills: ['Layer 4', 'EscrowCancel', 'tesSUCCESS', 'Tx 8D3AD56A…'],
  },
  {
    actTag: '09 · OFFLINE PAYMENTS · TICKET × PAYCHAN',
    badge: 'Offline Payments · Two Complementary XRPL Primitives',
    id: '09-offline-arch',
    kind: 'card-offline',
    lowerThirdSub:
      'Tickets for 1-to-many payments & proxy claims; Payment Channels for store tabs, no double spend if redeemed before close',
    lowerThirdTitle: 'Two native XRPL rails that keep payments circulating offline',
    narration:
      'When cell towers are down, xrpeco pairs two native XRPL tools. Pre-reserved Tickets sign one-off payments or proxy relief claims to anyone via QR relay. For repeat purchases at a local shelter store, prepaid Payment Channels rule out double-spending, as long as the store redeems before the channel closes.',
    pills: ['Ticket (1-to-Many)', 'PaymentChannel (Prepaid)', 'tfClose + SettleDelay'],
  },
  {
    actTag: '10 · INDEPENDENT VERIFY & DONOR FLOWS',
    badge: 'Independent Verify · PASS, Donor Flows & /status Audit',
    clip: { file: `${OUT_DIR}/film41-en/03-verify.mp4`, start: 5.0 },
    id: '10-verify',
    kind: 'live',
    lowerThirdSub:
      'Verify re-derives each grant from published rules against our API’s ledger view; tools/audit.ts recomputes from a ledger node and compares with what the API claims',
    lowerThirdTitle: 'Recompute the published rules and match the ledger record',
    narration:
      'With one click on Verify, anyone recomputes the published statutory rules for an escrow and matches them against the ledger record read through our API, ending in a PASS. Each donor’s held, paid-out and returned RLUSD is computed from the ledger grants, not stored by us. tools/audit.ts recomputes the same check from a ledger node and compares it with what our API claims.',
    pills: ['Verify PASS', 'AI record PASS', 'Donor flows from the ledger', 'tools/audit.ts'],
  },
  {
    actTag: '11 · GLASS DONATION BOX',
    badge: 'Transparent Giving · On-Ledger Totals, Thousand Cranes & Payouts',
    clip: { end: 18.3, file: `${OUT_DIR}/film40-en/01-box.mp4`, start: 0.7 },
    id: '11-box',
    kind: 'live',
    lowerThirdSub:
      'Balances, Thousand Cranes (one per gift of 1 XRP or more), recipient payouts, and organizer reports read from XRPL; MPT vouchers sit on a separate issuer',
    lowerThirdTitle: 'Open donation boxes where every payout is traceable',
    narration:
      'Disaster donation boxes show every balance and payout straight from the public ledger. Each gift of 1 XRP or more folds one paper crane, and anyone can see which local vendor was paid, next to the organizer’s signed reports. Local relief vouchers use a separate XLS-33 MPT issuer account.',
    pills: ['Glass Donation Box', 'Thousand Cranes', 'On-Ledger Payouts'],
  },
  {
    actTag: '12 · HONEST BOUNDARIES & CLOSING',
    badge: 'What the ledger guarantees, and its limits · xrp.eco',
    id: '12-closing',
    kind: 'card-closing',
    lowerThirdSub:
      'Clear separation between what the XRP Ledger enforces and what remains operational trust',
    lowerThirdTitle: 'Keep goodwill circulating. Verify it on the ledger. xrpeco.',
    narration:
      'The XRP Ledger enforces escrow deadlines, donor-only reversion, and proxy authorization. Damage records stay the municipality’s responsibility, and in this demo our server holds the household keys. Ledger fees start at 0.00001 XRP, with no platform fee. Keep goodwill circulating, verified on the ledger.',
    pills: ['0.00001 XRP~ Fee', '0% Platform Fee', 'MIT Open Source'],
  },
];

// v3 films /proxy for the offline beat, where v2 draws the Ticket and PaymentChannel card: its words follow the screen.
const V3_TEXT = new Map<string, Pick<BeatSpec, 'badge' | 'narration'>>([
  [
    '09-offline-arch',
    lang === 'ja'
      ? {
          badge: '代わりに手続き · 安否の代理報告と紙の商品券',
          narration:
            '代理のページでは、携帯電話を持たない人の安否を、自分の鍵で署名して代わりに報告できます。紙の商品券は XRP を台帳に預け、コードを使った加盟店だけが受け取れます。',
        }
      : {
          badge: 'Act for Someone · Proxy Safety Reports & Paper-Voucher Escrow',
          narration:
            'Without a phone, a neighbour can act for you: post your safety report under their own key, or pay a local shop with a paper voucher, an XRP escrow only that shop can open with the printed code. Unused, it returns to the neighbour.',
        },
  ],
]);

const BEATS = (lang === 'ja' ? beatsJa() : beatsEn()).map((beat) =>
  V3 ? { ...beat, ...V3_TEXT.get(beat.id) } : beat,
);

// v3 shows the app full screen and keeps two of v2's cards: the opening (the three walls) and the closing trust
// boundary. The top-up beat shows its EscrowCreate on the explorer, the offline beat /proxy (record.ts return, proxy).
const V3_CLIPS = new Map<string, NonNullable<BeatSpec['clip']>>([
  // The damage map, then the oracle table with its score bars.
  [
    '04-statute',
    {
      end: 26.6,
      file: `${OUT_DIR}/film53${lang === 'ja' ? '' : '-en'}/01-eligibility.mp4`,
      start: 0.5,
    },
  ],
  [
    '06b-repeat',
    { file: `${OUT_DIR}/film52${lang === 'ja' ? '' : '-en'}/02-return.mp4`, start: 0.3 },
  ],
  [
    '09-offline-arch',
    { file: `${OUT_DIR}/film51${lang === 'ja' ? '' : '-en'}/01-proxy.mp4`, start: 0.3 },
  ],
]);

const clipOf = (beat: BeatSpec) => (V3 ? (V3_CLIPS.get(beat.id) ?? beat.clip) : beat.clip);

// v3's only overlay: a scrim under the captions and the beat's layer badge in the corner.
const v3OverlayHtml = (beat: BeatSpec) => `<!doctype html><html><head><meta charset="utf-8"><style>
html,body{margin:0;width:${W}px;height:${H}px;background:transparent;overflow:hidden}
.scrim{position:absolute;left:0;right:0;bottom:0;height:300px;background:linear-gradient(to bottom,rgba(10,14,22,0),rgba(10,14,22,.82))}
.chip{position:absolute;left:40px;bottom:196px;max-width:900px;display:flex;align-items:center;gap:12px;padding:9px 16px 9px 12px;border-radius:999px;
background:rgba(16,20,29,.78);border:1px solid rgba(255,255,255,.14);color:#f4efe6;font:600 19px/1 'Hiragino Sans','Helvetica Neue',sans-serif}
.chip svg{width:26px;height:26px;flex:none;color:#e0533d}
.chip span{overflow:hidden;white-space:nowrap;text-overflow:ellipsis}
</style></head><body><div class="scrim"></div><div class="chip">${ECO_SVG}<span>${esc(beat.badge)}</span></div></body></html>`;

// Speech-only pronunciation overrides (e.g. 止めず is read とどめず, not やめず); subtitles keep the original text.
const normalizeSpeech = (text: string) => {
  if (lang === 'en') {
    return text
      .replaceAll(/\bxrpeco\b/gi, 'X R P eco')
      .replaceAll(/\bXRP Ledger\b/g, 'X R P Ledger')
      .replaceAll(/\bXRPL\b/g, 'X R P L')
      .replaceAll(/\bRLUSD\b/g, 'R L U S D')
      .replaceAll(/\bECO_DAIRI proxy\b/g, 'proxy')
      .replaceAll(/\bECO_DAIRI\b/g, 'eco dye-ree')
      .replaceAll(/\btecDUPLICATE\b/g, 'T E C duplicate')
      .replaceAll(/\bEkō\b/g, 'eh-koh');
  }

  return text
    .replaceAll('手元に止めず', '手元にとどめず')
    .replaceAll('善意を止めない', '善意をとめない')
    .replaceAll('止めない', 'とめない')
    .replaceAll('止めず', 'とめず')
    .replaceAll('止まります', 'とまります')
    .replaceAll('止まらない', 'とまらない')
    .replaceAll('回向', 'えこう')
    .replaceAll('墨田区', 'すみだく')
    .replaceAll('罹災証明', 'りさいしょうめい')
    .replaceAll('別口座', 'べつこうざ')
    .replaceAll('xrpeco', 'エックスアールピーエコ')
    .replaceAll('XRP Ledger', 'エックスアールピー・レジャー')
    .replaceAll('RLUSD', 'アールエル・ユーエスディー')
    .replaceAll('XRP', 'エックスアールピー')
    .replaceAll('NFT', 'エヌエフティー')
    .replaceAll('QRコード', 'キューアールコード')
    .replaceAll('QR', 'キューアール')
    .replaceAll('AI', 'エーアイ')
    .replaceAll('tools/audit.ts', '監査スクリプト')
    .replaceAll('0.00001', 'じゅうまんぶんのいち');
};

const splitSentences = (text: string) =>
  text
    .split(/(?<=[。！？])\s*|(?<=[.!?])(?<!\bMrs?\.)(?<!\bDr\.)\s+/)
    .map((s) => s.trim())
    .filter(Boolean);

const probe = (file: string) =>
  Number(
    execFileSync(
      'ffprobe',
      ['-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', file],
      { encoding: 'utf8' },
    ).trim(),
  );

const synthSentence = (text: string): string => {
  const spoken = normalizeSpeech(text);
  const hash = createHash('sha1')
    .update(`v22-${lang}\n${VOICE}\n${VOICE_RATE}\n${spoken}`)
    .digest('hex');
  const cached = `${TTS_CACHE}/v22-${lang}-${hash}.mp3`;

  if (existsSync(cached) && statSync(cached).size > 0) {
    return cached;
  }

  for (let attempt = 1; attempt <= 4; attempt++) {
    const part = `${cached}.part`;

    try {
      execFileSync(
        'uvx',
        [
          '--from',
          'edge-tts',
          'edge-tts',
          '--voice',
          VOICE,
          '--rate',
          VOICE_RATE,
          '--text',
          spoken,
          '--write-media',
          part,
        ],
        { stdio: 'pipe', timeout: 90_000 },
      );

      if (existsSync(part) && statSync(part).size > 0) {
        renameSync(part, cached);

        return cached;
      }
    } catch {
      // edge-tts is an online service: a failed or empty take is requested again, up to 4 times.
    }
  }

  throw new Error(`edge-tts failed for: ${text}`);
};

const pad = (n: number, w = 2) => String(n).padStart(w, '0');
const srtTime = (sec: number) => {
  const ms = Math.round(sec * 1000);

  return `${pad(Math.floor(ms / 3_600_000))}:${pad(Math.floor(ms / 60_000) % 60)}:${pad(Math.floor(ms / 1000) % 60)},${pad(ms % 1000, 3)}`;
};

const esc = (s: string) =>
  s.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');

const baseCss = `
  * { box-sizing: border-box; margin: 0; padding: 0; }
  body {
    width: 1920px; height: 1080px; overflow: hidden;
    font-family: "Hiragino Sans", "Hiragino Kaku Gothic ProN", "Inter", system-ui, sans-serif;
    color: #F4F6FA;
    background: radial-gradient(1200px 700px at 85% 15%, rgba(199,62,45,0.16), transparent 60%),
                radial-gradient(1000px 650px at 15% 85%, rgba(56,116,203,0.18), transparent 60%),
                linear-gradient(145deg, #070D19 0%, #0D172A 52%, #08101E 100%);
  }
  .serif { font-family: "Hiragino Mincho ProN", "Georgia", serif; }
  .mono { font-family: "SF Mono", "JetBrains Mono", Menlo, monospace; }
`;

const openCardHtml = () => {
  const copy =
    lang === 'ja'
      ? {
          b1d: '災害救助法・支援法をコード化。個人情報を書かず、模擬自治体が XLS-70 資格を発行。発行は 2-of-3 の複数署名で職員 2 人が承認（testnet の鍵 3 つは 1 つのデモ用シードから導出し、デモのサーバーが保持）。',
          b1t: '資格の壁を、法律で解く',
          b2d: '代理資格・Ticket 圏外 QR・PayChan 前払いチャネルで、誰も取り残さない。',
          b2t: '圏外と高齢者の壁を解く',
          b3d: 'XLS-85 RLUSD エスクロー。未請求分は期限後に元の口座へ戻り、次の世帯へ回る。',
          b3t: '透明性と返還の壁を解く',
          h1a: '通信が絶たれても、',
          h1b: '支援と証明',
          h1c: 'は止まらない。',
          kicker: '回向（えこう） ── 善意を止めず、必要な人へ回し届ける',
          lead: '届いた支援も、届かなかった返還も。公開台帳で確かめられる災害支援。',
        }
      : {
          b1d: 'Disaster statutes encoded deterministically. Zero-PII XLS-70 credentials from a mock municipal issuer under 2-of-3 multisig: two staff approve each (testnet: all three keys derive from one demo seed the server holds).',
          b1t: 'Eligibility by published law',
          b2d: 'ECO_DAIRI proxy claims, offline Ticket QR relays, and prepaid Payment Channels.',
          b2t: 'Works offline & without a phone',
          b3d: 'XLS-85 RLUSD TokenEscrow returns unclaimed funds strictly to donors for reallocation.',
          b3t: 'Transparent flow & reversion',
          h1a: 'Even when networks fail,',
          h1b: 'relief & proof',
          h1c: ' keep moving.',
          kicker: 'EKO (回向) ── TURN GOODWILL OUTWARD SO HELP KEEPS CIRCULATING',
          lead: 'What reaches survivors—and what returns unclaimed. Disaster relief on the XRP Ledger.',
        };

  return `<!doctype html><html><head><meta charset="utf-8"><style>
${baseCss}
.wrap { width: 1920px; height: 1080px; padding: 86px 110px; display: flex; flex-direction: column; justify-content: space-between; position: relative; }
.grid-bg {
  position: absolute; inset: 0; opacity: 0.08;
  background-image: linear-gradient(rgba(212,175,106,0.5) 1px, transparent 1px), linear-gradient(90deg, rgba(212,175,106,0.5) 1px, transparent 1px);
  background-size: 72px 72px;
}
.top { display: flex; justify-content: space-between; align-items: center; position: relative; z-index: 2; }
.brand { display: flex; align-items: center; gap: 20px; }
.seal { width: 64px; height: 64px; color: #D94532; filter: drop-shadow(0 6px 18px rgba(217,69,50,0.45)); }
.brand-name { font-size: 36px; font-weight: 700; letter-spacing: 0.04em; }
.brand-sub { font-size: 16px; color: #D4AF6A; letter-spacing: 0.22em; margin-top: 2px; }
.tag { border: 1px solid rgba(212,175,106,0.45); background: rgba(212,175,106,0.1); color: #F1D89F; padding: 10px 22px; border-radius: 999px; font-size: 18px; letter-spacing: 0.12em; }
.hero { position: relative; z-index: 2; max-width: 1580px; }
.kicker { color: #E26352; font-size: 22px; font-weight: 700; letter-spacing: 0.12em; margin-bottom: 22px; }
h1 { font-size: 74px; line-height: 1.22; font-weight: 700; letter-spacing: -0.01em; margin-bottom: 28px; }
h1 .accent { color: #F5D99B; }
.lead { font-size: 28px; line-height: 1.6; color: rgba(244,246,250,0.84); max-width: 1360px; }
.walls { position: relative; z-index: 2; display: grid; grid-template-columns: repeat(3, 1fr); gap: 28px; }
.wall { background: rgba(15, 26, 46, 0.82); border: 1px solid rgba(255,255,255,0.12); border-top: 3px solid #D94532; border-radius: 18px; padding: 28px 30px; }
.wall.b2 { border-top-color: #38BDF8; }
.wall.b3 { border-top-color: #D4AF6A; }
.wall-num { font-size: 15px; letter-spacing: 0.18em; color: #94A3B8; margin-bottom: 10px; }
.wall-title { font-size: 27px; font-weight: 700; margin-bottom: 10px; }
.wall-desc { font-size: 19px; line-height: 1.55; color: rgba(244,246,250,0.78); }
</style></head><body><div class="wrap"><div class="grid-bg"></div>
  <div class="top">
    <div class="brand">
      <div class="seal">${ECO_SVG}</div>
      <div>
        <div class="brand-name">xrpeco</div>
        <div class="brand-sub mono">回向 · EKŌ · OPEN LEDGER RELIEF</div>
      </div>
    </div>
    <div class="tag mono">XRP LEDGER TESTNET LIVE PROOF</div>
  </div>
  <div class="hero">
    <div class="kicker">${esc(copy.kicker)}</div>
    <h1 class="serif">${esc(copy.h1a)}<br><span class="accent">${esc(copy.h1b)}</span>${esc(copy.h1c)}</h1>
    <p class="lead">${esc(copy.lead)}</p>
  </div>
  <div class="walls">
    <div class="wall">
      <div class="wall-num mono">WALL 1 · ELIGIBILITY → LAYER 1</div>
      <div class="wall-title">${esc(copy.b1t)}</div>
      <div class="wall-desc">${esc(copy.b1d)}</div>
    </div>
    <div class="wall b2">
      <div class="wall-num mono">WALL 2 · OFFLINE &amp; PROXY → LAYER 2</div>
      <div class="wall-title">${esc(copy.b2t)}</div>
      <div class="wall-desc">${esc(copy.b2d)}</div>
    </div>
    <div class="wall b3">
      <div class="wall-num mono">WALL 3 · TRANSPARENCY → LAYERS 3–4</div>
      <div class="wall-title">${esc(copy.b3t)}</div>
      <div class="wall-desc">${esc(copy.b3d)}</div>
    </div>
  </div>
</div></body></html>`;
};

const repeatCardHtml = () => {
  const copy =
    lang === 'ja'
      ? {
          foot: 'テストネットで検証済み（法律とは別の給付）：2 件の資格保持はアプリが判定し、Verify が台帳の記録と再照合します。',
          h1: '再度の災害に、法律とは別の上乗せ給付 ── 台帳の証拠。',
          kicker: 'LAYERS 1 & 3 · REPEAT-DISASTER TOP-UP (VOLUNTARY) · TESTNET PROOF',
          leftDesc:
            '余震イベントごとの受給資格を XLS-70 で発行。同じ口座・同じ余震への 2 度目の発行は台帳が拒否します。別の口座での二重受給は、住民 ID の照合でアプリが防ぎます。',
          leftFacts: [
            ['資格タイプ', 'ECO_RISAI_JMA-2026-TOKYO-BAY-M64-AFTERSHOCK'],
            ['2 度目の発行結果', 'tecDUPLICATE（2-of-3 署名 · 手数料のみ · validated）'],
            ['テストネット Tx', '97D4CABC024CD13A9F9770442549F741E5E77B9F9EBF3EEBD749612BEFD1C9AE'],
          ],
          leftTag: 'LAYER 1 · XLS-70 AFTERSHOCK CREDENTIAL',
          leftTitle: '同じ口座への余震資格の二重発行は台帳が拒否',
          rightDesc:
            '法定給付ではなく国際プールの独自基準。本震と余震の両方の資格を持つ世帯へ、一律 10 万円（テストネット 1/10,000 縮尺で 0.06 RLUSD）をエスクローで確保します。',
          rightFacts: [
            ['支援団体（法律とは別の給付）', '国際支援基金・模擬（rJfXExNo…W5db） · 一律 10 万円'],
            ['エスクロー結果', 'tesSUCCESS（EscrowCreate · Seq #241754 · 0.06 RLUSD）'],
            ['テストネット Tx', '1A4D0566D1070C4A588763FE156F677B9CF8AEF67A41CF8B89FA5735C9EC48D2'],
          ],
          rightTag: 'LAYER 3 · VOLUNTARY INTERNATIONAL POOL',
          rightTitle: '国際プールが法律とは別に一律 10 万円を上乗せ',
        }
      : {
          foot: 'Verified on XRPL Testnet (voluntary, beyond the law): the app checks both event credentials on the ledger, and Verify re-checks them.',
          h1: 'Voluntary repeat-disaster top-up — ledger evidence.',
          kicker: 'LAYERS 1 & 3 · REPEAT-DISASTER TOP-UP (VOLUNTARY) · TESTNET PROOF',
          leftDesc:
            "An aftershock receives its own XLS-70 credential type. A second issuance to the same account for the same aftershock is refused by the ledger; duplicates across accounts are stopped by the app's resident-ID match.",
          leftFacts: [
            ['CredentialType', 'ECO_RISAI_JMA-2026-TOKYO-BAY-M64-AFTERSHOCK'],
            ['Duplicate result', 'tecDUPLICATE (2-of-3 multisig · fee only · validated)'],
            ['Testnet Tx', '97D4CABC024CD13A9F9770442549F741E5E77B9F9EBF3EEBD749612BEFD1C9AE'],
          ],
          leftTag: 'LAYER 1 · XLS-70 AFTERSHOCK CREDENTIAL',
          leftTitle: 'Duplicate aftershock credential refused',
          rightDesc:
            'Outside statutory rules, the international pool grants a flat 100,000-yen top-up (0.06 RLUSD at 1/10,000 testnet scale) when a household holds both credentials.',
          rightFacts: [
            [
              'Donor (voluntary)',
              'International relief fund, mock (rJfXExNo…W5db) · flat ¥100,000',
            ],
            ['EscrowCreate result', 'tesSUCCESS (Seq #241754 · 0.06 RLUSD locked)'],
            ['Testnet Tx', '1A4D0566D1070C4A588763FE156F677B9CF8AEF67A41CF8B89FA5735C9EC48D2'],
          ],
          rightTag: 'LAYER 3 · VOLUNTARY INTERNATIONAL POOL',
          rightTitle: 'International pool flat 100,000-yen top-up',
        };

  const renderFacts = (facts: ReadonlyArray<ReadonlyArray<string>>) =>
    facts
      .map(
        ([label = '', value = '']) =>
          `<div class="fact"><div class="fl">${esc(label)}</div><div class="fv mono">${esc(value)}</div></div>`,
      )
      .join('');

  return `<!doctype html><html><head><meta charset="utf-8"><style>
${baseCss}
.wrap { width: 1920px; height: 1080px; padding: 76px 104px; display: flex; flex-direction: column; justify-content: space-between; }
.header { border-bottom: 1px solid rgba(255,255,255,0.14); padding-bottom: 24px; }
.k { color: #10B981; font-size: 18px; letter-spacing: 0.18em; margin-bottom: 10px; }
h1 { font-size: 50px; font-weight: 700; }
.cols { display: grid; grid-template-columns: 1fr 1fr; gap: 36px; margin: 28px 0; flex: 1; }
.card { border-radius: 20px; padding: 34px 38px; display: flex; flex-direction: column; gap: 20px; }
.card.dup { background: rgba(217, 69, 50, 0.08); border: 1px solid rgba(217, 69, 50, 0.45); }
.card.esc { background: rgba(16, 185, 129, 0.08); border: 1px solid rgba(16, 185, 129, 0.45); }
.ctag { font-size: 15px; letter-spacing: 0.16em; font-weight: 700; }
.dup .ctag { color: #FCA5A5; }
.esc .ctag { color: #6EE7B7; }
.ctitle { font-size: 30px; font-weight: 700; }
.cdesc { font-size: 20px; line-height: 1.55; color: rgba(244,246,250,0.86); }
.facts { display: flex; flex-direction: column; gap: 14px; margin-top: auto; }
.fact { background: rgba(7, 13, 25, 0.68); border: 1px solid rgba(255,255,255,0.12); border-radius: 12px; padding: 14px 18px; }
.fl { font-size: 14px; color: #94A3B8; letter-spacing: 0.06em; margin-bottom: 6px; }
.fv { font-size: 17px; color: #F8FAFC; word-break: break-all; line-height: 1.4; }
.foot { background: rgba(15,26,46,0.9); border: 1px solid rgba(212,175,106,0.35); border-radius: 16px; padding: 24px 34px; font-size: 21px; color: #F1D89F; }
</style></head><body><div class="wrap">
  <div class="header">
    <div class="k mono">${esc(copy.kicker)}</div>
    <h1 class="serif">${esc(copy.h1)}</h1>
  </div>
  <div class="cols">
    <div class="card dup">
      <div class="ctag mono">${esc(copy.leftTag)}</div>
      <div class="ctitle">${esc(copy.leftTitle)}</div>
      <div class="cdesc">${esc(copy.leftDesc)}</div>
      <div class="facts">${renderFacts(copy.leftFacts)}</div>
    </div>
    <div class="card esc">
      <div class="ctag mono">${esc(copy.rightTag)}</div>
      <div class="ctitle">${esc(copy.rightTitle)}</div>
      <div class="cdesc">${esc(copy.rightDesc)}</div>
      <div class="facts">${renderFacts(copy.rightFacts)}</div>
    </div>
  </div>
  <div class="foot">${esc(copy.foot)}</div>
</div></body></html>`;
};

const offlineCardHtml = () => {
  const copy =
    lang === 'ja'
      ? {
          foot: 'ハイブリッド設計：誰とでも 1 回払える Ticket と、馴染みの店舗で二重払いを防ぐ PaymentChannel を補完的に運用。',
          h1: '圏外でも支援を巡らせる、2 通りの XRPL 決済設計。',
          kicker: 'OFFLINE PAYMENTS ARCHITECTURE · TICKET × PAYMENT CHANNEL',
          leftItems: [
            '1 対多（不特定の相手・避難所の隣人・代理の EscrowFinish）',
            'XRP・RLUSD・MPT 商品券に対応',
            'Sequence = 0 + TicketSequence（LastLedgerSequence なし）で任意の第三者が QR 中継',
            '通信復帰前の二重払い被害を抑える上限設定（20 XRP / 100 RLUSD）',
          ],
          leftTag: '1-TO-MANY · ANY ASSET',
          leftTitle: 'Ticket 圏外決済 ＆ 代理請求',
          rightItems: [
            '1 対 1（事前に開いた避難所近くの店舗・常連の支援先）',
            'XRP をチャネルに事前ロック（1 準備金 0.2 XRP で無制限の連続決済）',
            '累計額の単調増加署名で二重払いなし（店は 3 日か 7 日の SettleDelay の間に請求する）',
            '不要時は tfClose（0x00020000）で閉鎖を予約し、SettleDelay の経過後に未使用 XRP と準備金を回収',
          ],
          rightTag: '1-TO-1 · PREPAID',
          rightTitle: 'PaymentChannel 前払いチャネル',
        }
      : {
          foot: 'Complementary design: Tickets for ad-hoc 1-to-many payments and proxy claims, paired with prepaid Payment Channels at trusted local stores.',
          h1: 'Two native XRPL rails that keep payments circulating offline.',
          kicker: 'OFFLINE PAYMENTS ARCHITECTURE · TICKET × PAYMENT CHANNEL',
          leftItems: [
            '1-to-many: pay any neighbor or merchant, or sign offline proxy EscrowFinish',
            'Supports XRP, RLUSD, and XLS-33 MPT relief vouchers',
            'Sequence = 0 + TicketSequence (no LastLedgerSequence) for tamper-evident third-party QR relay',
            'Explicit per-QR caps (20 XRP / 100 RLUSD) bound offline double-spend exposure',
          ],
          leftTag: '1-TO-MANY · ANY ASSET',
          leftTitle: 'Ticket Offline Payments & Claims',
          rightItems: [
            '1-to-1: repeat purchases at a known local shelter shop or partner',
            'Pre-locked XRP in one 0.2 XRP channel reserve for unlimited incremental claims',
            'Monotonic cumulative signatures rule out double spends, as long as the store redeems within the 3- or 7-day SettleDelay',
            'tfClose (0x00020000) schedules the close; unused XRP and the reserve come back after SettleDelay',
          ],
          rightTag: '1-TO-1 · PREPAID',
          rightTitle: 'Prepaid Payment Channels',
        };

  return `<!doctype html><html><head><meta charset="utf-8"><style>
${baseCss}
.wrap { width: 1920px; height: 1080px; padding: 76px 104px; display: flex; flex-direction: column; justify-content: space-between; }
.header { border-bottom: 1px solid rgba(255,255,255,0.14); padding-bottom: 24px; }
.k { color: #38BDF8; font-size: 18px; letter-spacing: 0.2em; margin-bottom: 10px; }
h1 { font-size: 52px; font-weight: 700; }
.cols { display: grid; grid-template-columns: 1fr 1fr; gap: 36px; margin: 28px 0; flex: 1; }
.card { border-radius: 20px; padding: 36px 40px; display: flex; flex-direction: column; gap: 18px; }
.card.t { background: rgba(217, 69, 50, 0.08); border: 1px solid rgba(217, 69, 50, 0.45); }
.card.p { background: rgba(56, 189, 248, 0.08); border: 1px solid rgba(56, 189, 248, 0.45); }
.ctag { font-size: 15px; letter-spacing: 0.18em; font-weight: 700; }
.t .ctag { color: #FCA5A5; }
.p .ctag { color: #7DD3FC; }
.ctitle { font-size: 32px; font-weight: 700; margin-bottom: 4px; }
ul { list-style: none; display: flex; flex-direction: column; gap: 18px; }
li { font-size: 22px; line-height: 1.5; padding-left: 24px; position: relative; color: rgba(244,246,250,0.92); }
li::before { content: "▸"; position: absolute; left: 0; color: #D4AF6A; }
.foot { background: rgba(15,26,46,0.9); border: 1px solid rgba(212,175,106,0.35); border-radius: 16px; padding: 24px 34px; font-size: 22px; color: #F1D89F; }
</style></head><body><div class="wrap">
  <div class="header">
    <div class="k mono">${esc(copy.kicker)}</div>
    <h1 class="serif">${esc(copy.h1)}</h1>
  </div>
  <div class="cols">
    <div class="card t">
      <div class="ctag mono">${esc(copy.leftTag)}</div>
      <div class="ctitle">${esc(copy.leftTitle)}</div>
      <ul>${copy.leftItems.map((i) => `<li>${esc(i)}</li>`).join('')}</ul>
    </div>
    <div class="card p">
      <div class="ctag mono">${esc(copy.rightTag)}</div>
      <div class="ctitle">${esc(copy.rightTitle)}</div>
      <ul>${copy.rightItems.map((i) => `<li>${esc(i)}</li>`).join('')}</ul>
    </div>
  </div>
  <div class="foot">${esc(copy.foot)}</div>
</div></body></html>`;
};

const closingCardHtml = () => {
  const copy =
    lang === 'ja'
      ? {
          h1: '台帳が強制すること、運用に委ねられること。',
          k: 'HONEST TRUST BOUNDARY · 検証できる範囲と限界',
          offHead: '自治体・アプリ運用に委ねられる境界',
          offItems: [
            '<b>罹災情報・住民名簿の正確さ：</b>台帳は元データの正しさを検証できないため、自治体側の認証・監査が必要',
            '<b>Ticket 圏外払いの残高保証：</b>通信復帰までは残高を保証できないため 20 XRP / 100 RLUSD 上限と PayChan で制御',
            '<b>独立検証ツール：</b>検証ボタンは公開ルールで各給付を再計算し、当アプリ経由で読んだ台帳の記録と照合。tools/audit.ts は台帳ノードから直接読み、API の応答と照合する',
          ],
          onHead: 'XRP Ledger の台帳が強制する領域',
          onItems: [
            '<b>XLS-85 RLUSD エスクロー：</b>宛先・期限・未請求分の支援団体口座への返還（EscrowCancel）',
            '<b>XLS-70 ＋ DepositPreauth：</b>同一口座・同一災害の二重資格拒否（tecDUPLICATE）と無資格代理請求の遮断',
            '<b>Ticket ＆ PaymentChannel：</b>圏外署名の中継は書き換えを署名で検出・閉鎖前に請求する店舗への二重払いなし',
            '<b>XLS-33 MPT ＋ XLS-46 DynamicNFT：</b>商品券口座の分離回収と、寄付者が自分で発行し、第三者へ転売できない判子',
          ],
          slogan1: '善意を巡らせる。',
          slogan2: '台帳で確かめる。',
        }
      : {
          h1: 'What the ledger enforces — and what stays operational trust.',
          k: 'HONEST TRUST BOUNDARY · VERIFIABLE GUARANTEES & LIMITS',
          offHead: 'Operational & Municipal Boundaries',
          offItems: [
            '<b>Damage records & resident register:</b> the ledger cannot verify source accuracy; municipal auditing stays essential',
            '<b>Offline Ticket balance risk:</b> bounded by 20 XRP / 100 RLUSD caps, paired with Payment Channels for repeat shops',
            '<b>Independent auditability:</b> browser Verify recomputes each grant from the published rules and matches the ledger record read through our API; tools/audit.ts recomputes from a ledger node and compares with what the API claims',
          ],
          onHead: 'Enforced Cryptographically by XRPL',
          onItems: [
            '<b>XLS-85 RLUSD TokenEscrow:</b> destination, deadline, and donor-only reversion via EscrowCancel',
            '<b>XLS-70 + DepositPreauth:</b> one credential per account and event (tecDUPLICATE) and ledger rejection of unaccredited claims',
            '<b>Ticket &amp; PaymentChannel:</b> tamper-evident offline QR relays and store channels with no double spend when redeemed before close',
            '<b>XLS-33 MPT + XLS-46 DynamicNFT:</b> isolated voucher clawback and stamps each donor mints for themselves, never resold to third parties',
          ],
          slogan1: 'Keep goodwill circulating.',
          slogan2: 'Verify it on the ledger.',
        };

  return `<!doctype html><html><head><meta charset="utf-8"><style>
${baseCss}
.wrap { width: 1920px; height: 1080px; padding: 76px 104px; display: flex; flex-direction: column; justify-content: space-between; }
.header { display: flex; justify-content: space-between; align-items: flex-end; border-bottom: 1px solid rgba(255,255,255,0.14); padding-bottom: 24px; }
.h-left .k { color: #D4AF6A; font-size: 18px; letter-spacing: 0.2em; margin-bottom: 8px; }
.h-left h1 { font-size: 48px; font-weight: 700; }
.h-right { text-align: right; }
.h-right .url { font-size: 28px; color: #7DD3FC; font-weight: 600; }
.h-right .meta { font-size: 17px; color: #94A3B8; margin-top: 6px; }
.cols { display: grid; grid-template-columns: 1fr 1fr; gap: 36px; margin: 28px 0; flex: 1; }
.col { border-radius: 20px; padding: 34px 38px; display: flex; flex-direction: column; gap: 20px; }
.col.onchain { background: rgba(16, 185, 129, 0.08); border: 1px solid rgba(16, 185, 129, 0.4); }
.col.offchain { background: rgba(245, 158, 11, 0.08); border: 1px solid rgba(245, 158, 11, 0.4); }
.col-head { display: flex; align-items: center; gap: 14px; font-size: 27px; font-weight: 700; }
.dot { width: 14px; height: 14px; border-radius: 50%; }
.onchain .dot { background: #10B981; box-shadow: 0 0 14px #10B981; }
.offchain .dot { background: #F59E0B; box-shadow: 0 0 14px #F59E0B; }
ul { list-style: none; display: flex; flex-direction: column; gap: 16px; }
li { font-size: 21px; line-height: 1.5; padding-left: 22px; position: relative; color: rgba(244,246,250,0.92); }
li::before { content: "▸"; position: absolute; left: 0; color: #94A3B8; }
.footer { display: flex; justify-content: space-between; align-items: center; gap: 28px; background: rgba(15,26,46,0.9); border: 1px solid rgba(212,175,106,0.35); border-radius: 18px; padding: 26px 38px; }
.f-brand { display: flex; align-items: center; gap: 18px; }
.f-seal { width: 52px; height: 52px; color: #D94532; flex-shrink: 0; }
.f-slogan { font-size: 30px; font-weight: 700; letter-spacing: 0.01em; }
.f-slogan span { color: #F5D99B; }
.f-stats { display: flex; gap: 28px; }
.stat { text-align: right; }
.stat .v { font-size: 26px; font-weight: 700; color: #F4F6FA; }
.stat .l { font-size: 14px; color: #94A3B8; letter-spacing: 0.08em; }
</style></head><body><div class="wrap">
  <div class="header">
    <div class="h-left">
      <div class="k mono">${esc(copy.k)}</div>
      <h1 class="serif">${esc(copy.h1)}</h1>
    </div>
    <div class="h-right">
      <div class="url mono">https://xrp.eco</div>
      <div class="meta mono">MIT Open Source · XRPL Testnet Verified</div>
    </div>
  </div>
  <div class="cols">
    <div class="col onchain">
      <div class="col-head"><span class="dot"></span>${esc(copy.onHead)}</div>
      <ul>${copy.onItems.map((item) => `<li>${item}</li>`).join('')}</ul>
    </div>
    <div class="col offchain">
      <div class="col-head"><span class="dot"></span>${esc(copy.offHead)}</div>
      <ul>${copy.offItems.map((item) => `<li>${item}</li>`).join('')}</ul>
    </div>
  </div>
  <div class="footer">
    <div class="f-brand">
      <div class="f-seal">${ECO_SVG}</div>
      <div class="f-slogan serif">${esc(copy.slogan1)} <span>${esc(copy.slogan2)}</span> xrpeco</div>
    </div>
    <div class="f-stats mono">
      <div class="stat"><div class="v">0.00001 XRP~</div><div class="l">NETWORK FEE</div></div>
      <div class="stat"><div class="v">0%</div><div class="l">PLATFORM FEE</div></div>
      <div class="stat"><div class="v">5 Languages</div><div class="l">JA · EN · ZH · KO · VI</div></div>
    </div>
  </div>
</div></body></html>`;
};

const liveFrameHtml = (
  beat: BeatSpec,
  stepIndex: number,
  totalSteps: number,
) => `<!doctype html><html><head><meta charset="utf-8"><style>
* { box-sizing: border-box; margin: 0; padding: 0; }
body {
  width: 1920px; height: 1080px; overflow: hidden;
  font-family: "Hiragino Sans", "Hiragino Kaku Gothic ProN", "Inter", system-ui, sans-serif;
  color: #F4F6FA; background: transparent; position: relative;
}
.mono { font-family: "SF Mono", "JetBrains Mono", Menlo, monospace; }
.top-bar {
  position: absolute; top: 0; left: 0; right: 0; height: 84px;
  padding: 0 48px; display: flex; align-items: center; justify-content: space-between;
  background: linear-gradient(180deg, rgba(7,13,25,0.96) 0%, rgba(7,13,25,0.82) 100%);
  border-bottom: 1px solid rgba(212,175,106,0.25);
}
.left-meta { display: flex; align-items: center; gap: 16px; }
.seal { width: 38px; height: 38px; color: #D94532; }
.act-tag { font-size: 14px; letter-spacing: 0.16em; color: #D4AF6A; font-weight: 700; }
.act-badge { font-size: 19px; font-weight: 700; color: #F8FAFC; }
.pills { display: flex; gap: 10px; align-items: center; }
.pill {
  padding: 7px 14px; border-radius: 999px; font-size: 14px; font-weight: 600;
  background: rgba(56, 189, 248, 0.13); border: 1px solid rgba(56, 189, 248, 0.42); color: #BAE6FD;
}
.pill:first-child { background: rgba(217, 69, 50, 0.2); border-color: rgba(217, 69, 50, 0.55); color: #FECACA; }
.bezel {
  position: absolute; top: 96px; left: 200px; width: 1520px; height: 856px;
  border-radius: 16px; border: 2px solid rgba(212,175,106,0.38);
  box-shadow: 0 24px 64px rgba(0,0,0,0.65), inset 0 0 0 1px rgba(255,255,255,0.12);
  pointer-events: none;
}
.bottom-bar {
  position: absolute; bottom: 0; left: 0; right: 0; height: 118px;
  padding: 16px 52px; display: flex; align-items: center; justify-content: space-between;
  background: linear-gradient(0deg, rgba(7,13,25,0.98) 0%, rgba(7,13,25,0.88) 100%);
  border-top: 1px solid rgba(255,255,255,0.12);
}
.lt { display: flex; flex-direction: column; gap: 5px; max-width: 1470px; }
.lt-title { font-size: 27px; font-weight: 700; color: #F8FAFC; }
.lt-sub { font-size: 15.5px; color: #CBD5E1; }
.progress { display: flex; flex-direction: column; align-items: flex-end; gap: 8px; }
.progress-label { font-size: 14px; color: #94A3B8; letter-spacing: 0.12em; }
.dots { display: flex; gap: 6px; }
.pdot { width: 16px; height: 6px; border-radius: 99px; background: rgba(255,255,255,0.18); }
.pdot.done { background: #D4AF6A; }
.pdot.active { width: 34px; background: #D94532; }
</style></head><body>
  <div class="top-bar">
    <div class="left-meta">
      <div class="seal">${ECO_SVG}</div>
      <div>
        <div class="act-tag mono">${esc(beat.actTag)}</div>
        <div class="act-badge">${esc(beat.badge)}</div>
      </div>
    </div>
    <div class="pills mono">
      ${beat.pills.map((p) => `<span class="pill">${esc(p)}</span>`).join('')}
    </div>
  </div>
  <div class="bezel"></div>
  <div class="bottom-bar">
    <div class="lt">
      <div class="lt-title">${esc(beat.lowerThirdTitle)}</div>
      <div class="lt-sub">${esc(beat.lowerThirdSub)}</div>
    </div>
    <div class="progress">
      <div class="progress-label mono">XRPECO · ${String(stepIndex + 1).padStart(2, '0')} / ${String(totalSteps).padStart(2, '0')}</div>
      <div class="dots">
        ${Array.from({ length: totalSteps }, (_, i) => `<span class="pdot ${i < stepIndex ? 'done' : i === stepIndex ? 'active' : ''}"></span>`).join('')}
      </div>
    </div>
  </div>
</body></html>`;

const studioBgHtml = () => `<!doctype html><html><head><meta charset="utf-8"><style>
${baseCss}
.bg { width: 1920px; height: 1080px; position: relative; }
.grid {
  position: absolute; inset: 0; opacity: 0.06;
  background-image: linear-gradient(rgba(212,175,106,0.5) 1px, transparent 1px), linear-gradient(90deg, rgba(212,175,106,0.5) 1px, transparent 1px);
  background-size: 64px 64px;
}
</style></head><body><div class="bg"><div class="grid"></div></div></body></html>`;

console.log(`[${lang}] 1/4 Rendering editorial graphics & 1:1 studio HUD frames...`);
const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { height: H, width: W } });

const renderPng = async (html: string, outPath: string, omitBackground = false) => {
  await page.setContent(html, { waitUntil: 'load' });
  await page.screenshot({ omitBackground, path: outPath });
};

const bgPng = `${WORK_DIR}/studio-bg.png`;
await renderPng(studioBgHtml(), bgPng);
await renderPng(openCardHtml(), `${WORK_DIR}/01-open.png`);
await renderPng(repeatCardHtml(), `${WORK_DIR}/06b-repeat.png`);
await renderPng(offlineCardHtml(), `${WORK_DIR}/09-offline-arch.png`);
await renderPng(closingCardHtml(), `${WORK_DIR}/12-closing.png`);
const outroPng = `${WORK_DIR}/13-outro.png`;
const wafuPage = await browser.newPage({
  deviceScaleFactor: 1.5,
  viewport: { height: 720, width: 1280 },
});
await wafuPage.setContent(wafuOutroHtml(lang), { waitUntil: 'load' });
await wafuPage.screenshot({ path: outroPng });

for (const [idx, beat] of BEATS.entries()) {
  if (V3) {
    await renderPng(v3OverlayHtml(beat), `${WORK_DIR}/${beat.id}-hud.png`, true);
  } else if (beat.kind === 'live') {
    await renderPng(liveFrameHtml(beat, idx, BEATS.length), `${WORK_DIR}/${beat.id}-hud.png`, true);
  }
}
await browser.close();

const detectSpeechWindow = (wav: string, dur: number) => {
  const res = spawnSync(
    'ffmpeg',
    ['-i', wav, '-af', 'silencedetect=noise=-40dB:d=0.05', '-f', 'null', '-'],
    { encoding: 'utf8' },
  );
  const out = res.stderr || '';
  let speechStart = 0;
  let speechEnd = dur;
  for (const m of out.matchAll(/silence_start:\s*([\d.]+)[\s\S]*?silence_end:\s*([\d.]+)/g)) {
    const st = Number(m[1]);
    const en = Number(m[2]);
    if (st < 0.05) {
      speechStart = en;
    }
    if (Math.abs(en - dur) < 0.06) {
      speechEnd = st;
    }
  }
  if (speechEnd > speechStart + 0.3) {
    return { end: speechEnd, start: speechStart };
  }
  return { end: dur, start: 0 };
};

const splitCaptionText = (text: string): Array<string> => {
  const maxLen = lang === 'ja' ? 42 : 90;
  const minLen = lang === 'ja' ? 12 : 24;
  if (text.length <= maxLen) {
    return [text];
  }

  const findBreaks = (s: string): Array<number> => {
    const breaks: Array<number> = [];
    const primary = lang === 'ja' ? /、/g : /(?:[,:;]\s+|—)/g;
    for (const m of s.matchAll(primary)) {
      const pos = m.index + m[0].length;
      if (pos >= minLen && pos <= s.length - minLen) {
        breaks.push(pos);
      }
    }
    if (breaks.length === 0 && lang === 'en') {
      for (const m of s.matchAll(
        /\s+(?:and|or|so|for|with|from|via|against|without|while|alongside)\s+/g,
      )) {
        const pos = m.index;
        if (pos >= minLen && pos <= s.length - minLen) {
          breaks.push(pos);
        }
      }
    }
    return breaks;
  };

  const splitRec = (s: string): Array<string> => {
    if (s.length <= maxLen) {
      return [s];
    }
    const breaks = findBreaks(s);
    if (breaks.length === 0) {
      return [s];
    }
    const mid = s.length / 2;
    const best = breaks.reduce((a, b) => (Math.abs(b - mid) < Math.abs(a - mid) ? b : a));
    return [...splitRec(s.slice(0, best).trim()), ...splitRec(s.slice(best).trim())];
  };

  return splitRec(text);
};

console.log(`[${lang}] 2/4 Synthesizing natural untouched voice (${VOICE}, ${VOICE_RATE})...`);
const cues: Array<{ card: boolean; end: number; start: number; text: string }> = [];
const segments: Array<{ audio: string; duration: number; id: string; video: string }> = [];
let globalTime = 0;

for (const beat of BEATS) {
  const sentences = splitSentences(beat.narration);
  const parts: Array<{
    dur: number;
    file: string;
    pause: number;
    speechEnd: number;
    speechStart: number;
    text: string;
  }> = [];

  for (const sentence of sentences) {
    const mp3 = synthSentence(sentence);
    const wav = `${WORK_DIR}/${beat.id}-s${parts.length}.wav`;
    // No silenceremove: it would clip initial consonants and breaths.
    execFileSync('ffmpeg', ['-v', 'error', '-y', '-i', mp3, '-ar', '48000', '-ac', '2', wav]);
    const dur = probe(wav);
    const win = detectSpeechWindow(wav, dur);
    const pause = lang === 'ja' ? (sentence.length <= 20 ? 0.55 : 0.42) : 0.38;
    parts.push({
      dur,
      file: wav,
      pause,
      speechEnd: win.end,
      speechStart: win.start,
      text: sentence,
    });
  }

  const leadIn = 0.45;
  const tailOut = 0.65;
  const inputs: Array<string> = [
    '-f',
    'lavfi',
    '-t',
    String(leadIn),
    '-i',
    'anullsrc=r=48000:cl=stereo',
  ];
  let filterConcat = '[0:a]';
  let streamIdx = 1;
  let localCursor = leadIn;

  for (const [sIdx, part] of parts.entries()) {
    inputs.push('-i', part.file);
    filterConcat += `[${streamIdx}:a]`;
    streamIdx++;
    const chunks = splitCaptionText(part.text);
    const activeStart = globalTime + localCursor + part.speechStart;
    const activeEnd = Math.min(
      globalTime + localCursor + part.dur,
      globalTime + localCursor + part.speechEnd + 0.18,
    );
    const activeDur = Math.max(0.5, activeEnd - activeStart);
    const totalChars = chunks.reduce((sum, c) => sum + c.length, 0);
    let cueCursor = activeStart;
    for (const [cIdx, chunk] of chunks.entries()) {
      const share =
        cIdx === chunks.length - 1
          ? activeEnd - cueCursor
          : (activeDur * chunk.length) / totalChars;
      cues.push({
        card: !clipOf(beat),
        end: cueCursor + share,
        start: cueCursor,
        text: chunk,
      });
      cueCursor += share;
    }
    localCursor += part.dur;

    const gap = sIdx === parts.length - 1 ? tailOut : part.pause;
    inputs.push('-f', 'lavfi', '-t', String(gap), '-i', 'anullsrc=r=48000:cl=stereo');
    filterConcat += `[${streamIdx}:a]`;
    streamIdx++;
    localCursor += gap;
  }

  const sceneAudio = `${WORK_DIR}/${beat.id}.wav`;
  execFileSync('ffmpeg', [
    '-v',
    'error',
    '-y',
    ...inputs,
    '-filter_complex',
    `${filterConcat}concat=n=${streamIdx}:v=0:a=1[a]`,
    '-map',
    '[a]',
    '-ar',
    '48000',
    '-ac',
    '2',
    sceneAudio,
  ]);

  const beatDur = probe(sceneAudio);
  const sceneVideo = `${WORK_DIR}/${beat.id}.mp4`;

  console.log(`[${lang}] 3/4 Rendering ${beat.id} (${beatDur.toFixed(1)}s)...`);

  const clip = clipOf(beat);

  if (!clip) {
    const png = `${WORK_DIR}/${beat.id}.png`;
    const grow = `(1+0.025*t/${beatDur.toFixed(2)})`;
    execFileSync('ffmpeg', [
      '-v',
      'error',
      '-y',
      '-loop',
      '1',
      '-i',
      png,
      '-filter_complex',
      [
        `[0:v]scale=${W}:${H},fps=30,split[u][o]`,
        `[o]scale=w='2*trunc(${W / 2}*${grow})':h='2*trunc(${H / 2}*${grow})':eval=frame:flags=lanczos[z]`,
        `[u][z]overlay=x='-(w-W)/2':y='-(h-H)/2':eval=frame,format=yuv420p,fade=t=in:st=0:d=0.4,fade=t=out:st=${Math.max(0, beatDur - 0.4).toFixed(2)}:d=0.4[v]`,
      ].join(';'),
      '-map',
      '[v]',
      '-t',
      beatDur.toFixed(3),
      '-c:v',
      'libx264',
      '-pix_fmt',
      'yuv420p',
      '-crf',
      '18',
      '-an',
      sceneVideo,
    ]);
  } else if (clip) {
    const cDur = probe(clip.file);
    const st = clip.start ?? 0;
    const en = Math.min(cDur, clip.end ?? cDur);
    const rawDur = Math.max(1, en - st);
    // Playback speed stays within 0.65x..1.45x; a clip that ends early holds its last frame.
    const speedFactor = Math.max(0.65, Math.min(1.45, beatDur / rawDur));
    const hudPng = `${WORK_DIR}/${beat.id}-hud.png`;

    execFileSync('ffmpeg', [
      '-v',
      'error',
      '-y',
      '-loop',
      '1',
      '-i',
      bgPng,
      '-ss',
      String(st),
      '-to',
      String(en),
      '-i',
      clip.file,
      '-loop',
      '1',
      '-i',
      hudPng,
      '-filter_complex',
      [
        `[1:v]setpts=${speedFactor.toFixed(4)}*PTS,tpad=stop_mode=clone:stop_duration=20,fps=30,scale=${V3 ? `${W}:${H}` : '1520:856'}:flags=lanczos,setsar=1[app]`,
        `[0:v][app]overlay=${V3 ? '0:0' : '200:96'}:shortest=0[staged]`,
        `[staged][2:v]overlay=0:0:shortest=0,format=yuv420p,fade=t=in:st=0:d=0.35,fade=t=out:st=${Math.max(0, beatDur - 0.35).toFixed(2)}:d=0.35[v]`,
      ].join(';'),
      '-map',
      '[v]',
      '-t',
      beatDur.toFixed(3),
      '-c:v',
      'libx264',
      '-pix_fmt',
      'yuv420p',
      '-crf',
      '18',
      '-an',
      sceneVideo,
    ]);
  }

  segments.push({ audio: sceneAudio, duration: beatDur, id: beat.id, video: sceneVideo });
  globalTime += beatDur;
}

// The QR card closes the video, silent, after the trust-boundary card.
const OUTRO_SECONDS = 4.5;
const outroVideo = `${WORK_DIR}/13-outro.mp4`;
const outroAudio = `${WORK_DIR}/13-outro.wav`;
execFileSync('ffmpeg', [
  '-v',
  'error',
  '-y',
  '-loop',
  '1',
  '-i',
  outroPng,
  '-vf',
  `scale=${W}:${H},fps=30,format=yuv420p,fade=t=in:st=0:d=0.4`,
  '-t',
  String(OUTRO_SECONDS),
  '-c:v',
  'libx264',
  '-pix_fmt',
  'yuv420p',
  '-crf',
  '18',
  '-an',
  outroVideo,
]);
execFileSync('ffmpeg', [
  '-v',
  'error',
  '-y',
  '-f',
  'lavfi',
  '-i',
  'anullsrc=r=48000:cl=stereo',
  '-t',
  String(OUTRO_SECONDS),
  outroAudio,
]);
segments.push({ audio: outroAudio, duration: OUTRO_SECONDS, id: '13-outro', video: outroVideo });

console.log(`[${lang}] 4/4 Finalizing transparent -15 LUFS broadcast master...`);

const joinedVideo = `${WORK_DIR}/joined-video.mp4`;
const joinedSpeech = `${WORK_DIR}/joined-speech.wav`;

execFileSync('ffmpeg', [
  '-v',
  'error',
  '-y',
  ...segments.flatMap((s) => ['-i', s.video]),
  '-filter_complex',
  `${segments.map((_, i) => `[${i}:v]`).join('')}concat=n=${segments.length}:v=1:a=0[v]`,
  '-map',
  '[v]',
  '-c:v',
  'libx264',
  '-pix_fmt',
  'yuv420p',
  '-crf',
  '18',
  joinedVideo,
]);

execFileSync('ffmpeg', [
  '-v',
  'error',
  '-y',
  ...segments.flatMap((s) => ['-i', s.audio]),
  '-filter_complex',
  `${segments.map((_, i) => `[${i}:a]`).join('')}concat=n=${segments.length}:v=0:a=1[a]`,
  '-map',
  '[a]',
  '-ar',
  '48000',
  '-ac',
  '2',
  joinedSpeech,
]);

const finalMp4 = `${OUT_DIR}/demo-${STYLE}.${lang}.mp4`;
const finalSrt = `${OUT_DIR}/demo-${STYLE}.${lang}.srt`;

// Burned-in captions: a live beat's lower third occupies the bottom 118 px, so its captions sit above it at MarginV 150.
// Card beats have no lower third and fill the frame down to about y 1006, so their captions use the strip below.
// A box (BorderStyle 3) keeps the text readable over the explorer, the map and the forms alike.
const assTime = (sec: number) => {
  const centis = Math.round(sec * 100);
  const h = Math.floor(centis / 360_000);
  const m = Math.floor((centis % 360_000) / 6000);
  const s = Math.floor((centis % 6000) / 100);
  const cs = centis % 100;

  return `${h}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}.${String(cs).padStart(2, '0')}`;
};

// ASS reserves `{}` for override tags and `\N` for a break, so the cue text is escaped rather than passed through.
const assText = (text: string) =>
  text
    .replaceAll('\\', String.raw`\\`)
    .replaceAll('{', '(')
    .replaceAll('}', ')');

const assFile = `${WORK_DIR}/captions.ass`;
const captionFont = lang === 'ja' ? 'Hiragino Sans' : 'Helvetica Neue';
const ass = [
  '[Script Info]',
  'ScriptType: v4.00+',
  `PlayResX: ${W}`,
  `PlayResY: ${H}`,
  'WrapStyle: 0',
  'ScaledBorderAndShadow: yes',
  '',
  '[V4+ Styles]',
  'Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding',
  `Style: Caption,${captionFont},46,&H00FFFFFF,&H000000FF,&H0010141D,&HCC10141D,0,0,0,0,100,100,0,0,3,2,0,2,120,120,150,1`,
  // v3: no box; outline and shadow over the scrim. Two lines at most stay below the badge (bottom 196 px).
  `Style: AppCaption,${captionFont},${lang === 'ja' ? 44 : 42},&H00FFFFFF,&H000000FF,&H00141010,&H80000000,0,0,0,0,100,100,0,0,1,3,1,2,200,200,48,1`,
  `Style: CardCaption,${captionFont},40,&H00FFFFFF,&H000000FF,&H0010141D,&HCC10141D,0,0,0,0,100,100,0,0,3,2,0,2,120,120,14,1`,
  '',
  '[Events]',
  'Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text',
  ...cues.map(
    (cue) =>
      `Dialogue: 0,${assTime(cue.start)},${assTime(cue.end)},${cue.card ? 'CardCaption' : V3 ? 'AppCaption' : 'Caption'},,0,0,0,,${assText(cue.text)}`,
  ),
].join('\n');
writeFileSync(assFile, ass);

// ffmpeg runs from WORK_DIR so the filter can name `captions.ass`; every other path is made absolute here.
// No EQ or lowpass is applied.
execFileSync(
  'ffmpeg',
  [
    '-v',
    'error',
    '-y',
    '-i',
    resolve(joinedVideo),
    '-i',
    resolve(joinedSpeech),
    '-filter_complex',
    `[0:v]ass=captions.ass[vout];[1:a]highpass=f=70,loudnorm=I=-15:TP=-1.5:LRA=11,aresample=48000[aout]`,
    '-map',
    '[vout]',
    '-map',
    '[aout]',
    '-c:v',
    'libx264',
    '-preset',
    'medium',
    '-crf',
    '18',
    '-pix_fmt',
    'yuv420p',
    '-c:a',
    'aac',
    '-ar',
    '48000',
    '-b:a',
    '192k',
    '-movflags',
    '+faststart',
    resolve(finalMp4),
  ],
  { cwd: WORK_DIR },
);

const srtText = cues
  .map((c, i) => `${i + 1}\n${srtTime(c.start)} --> ${srtTime(c.end)}\n${c.text}\n`)
  .join('\n');
writeFileSync(finalSrt, srtText);

console.log(
  `[${lang}] Built ${finalMp4} (${probe(finalMp4).toFixed(1)}s) + ${finalSrt} (${cues.length} captions)`,
);
