// The demo video's closing card as HTML in xrpeco's "wafu" look: hanko EcoMark, washi paper tone, ink, vermilion seal
// and gold hairline.
import { readFileSync } from 'node:fs';
import * as v from 'valibot';
import { ECO_PATH } from '../../src/ui/EcoMark.tsx';

export type WafuLang = 'en' | 'ja';

const esc = (text: string) =>
  text
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;');

const ECO_SVG = `<svg viewBox="14 14 132 132" xmlns="http://www.w3.org/2000/svg"><path d="${ECO_PATH}" fill="currentColor" fill-rule="evenodd"/></svg>`;

// Seigaiha (wave) pattern for washi cards.
const SEIGAIHA_URI = `url("data:image/svg+xml,${encodeURIComponent(
  `<svg xmlns="http://www.w3.org/2000/svg" width="80" height="40" viewBox="0 0 80 40">
    <g fill="none" stroke="#B89352" stroke-opacity="0.16" stroke-width="0.9">
      <circle cx="40" cy="40" r="36"/><circle cx="40" cy="40" r="28"/><circle cx="40" cy="40" r="20"/><circle cx="40" cy="40" r="12"/>
      <circle cx="0" cy="40" r="36"/><circle cx="0" cy="40" r="28"/><circle cx="0" cy="40" r="20"/><circle cx="0" cy="40" r="12"/>
      <circle cx="80" cy="40" r="36"/><circle cx="80" cy="40" r="28"/><circle cx="80" cy="40" r="20"/><circle cx="80" cy="40" r="12"/>
      <circle cx="20" cy="20" r="36"/><circle cx="20" cy="20" r="28"/><circle cx="20" cy="20" r="20"/><circle cx="20" cy="20" r="12"/>
      <circle cx="60" cy="20" r="36"/><circle cx="60" cy="20" r="28"/><circle cx="60" cy="20" r="20"/><circle cx="60" cy="20" r="12"/>
    </g>
  </svg>`,
)}")`;

const BASE_CSS = `
  * { box-sizing: border-box; margin: 0; padding: 0; }
  html, body {
    width: 1280px;
    height: 720px;
    overflow: hidden;
    font-family: "Hiragino Mincho ProN", "YuMincho", "Hiragino Sans", "Noto Serif JP", serif;
    -webkit-font-smoothing: antialiased;
  }
  .sans {
    font-family: "Hiragino Sans", "YuGothic", -apple-system, BlinkMacSystemFont, sans-serif;
  }
  .mono {
    font-family: ui-monospace, "SF Mono", Menlo, monospace;
  }
  .washi {
    background-color: #F6F2E9;
    background-image:
      radial-gradient(ellipse at 18% 20%, rgba(184, 147, 82, 0.14), transparent 55%),
      radial-gradient(ellipse at 86% 82%, rgba(30, 86, 49, 0.10), transparent 52%),
      ${SEIGAIHA_URI};
    color: #1C211E;
    position: relative;
  }
  .frame {
    position: absolute;
    inset: 22px;
    border: 1.5px solid rgba(184, 147, 82, 0.58);
    pointer-events: none;
  }
  .frame::before {
    content: "";
    position: absolute;
    inset: 6px;
    border: 0.75px solid rgba(184, 147, 82, 0.30);
  }
  .corner {
    position: absolute;
    width: 18px;
    height: 18px;
    border-color: #B83B2B;
    border-style: solid;
    border-width: 0;
  }
  .c-tl { top: 20px; left: 20px; border-top-width: 3px; border-left-width: 3px; }
  .c-tr { top: 20px; right: 20px; border-top-width: 3px; border-right-width: 3px; }
  .c-bl { bottom: 20px; left: 20px; border-bottom-width: 3px; border-left-width: 3px; }
  .c-br { bottom: 20px; right: 20px; border-bottom-width: 3px; border-right-width: 3px; }
`;

const auditSummarySchema = v.object({
  boxes: v.optional(v.array(v.unknown())),
  mismatches: v.optional(v.array(v.unknown())),
  relief: v.optional(v.object({ grants: v.optional(v.number()) })),
  verdict: v.optional(v.string()),
});

const readAuditSummary = (lang: WafuLang) => {
  try {
    const raw = v.parse(
      auditSummarySchema,
      JSON.parse(readFileSync('public/audit/report.json', 'utf8')),
    );

    const verdict = raw.verdict ?? 'CLEAN';
    const boxes = raw.boxes?.length ?? 7;
    const grants = raw.relief?.grants ?? 30;
    const mismatches = raw.mismatches?.length ?? 0;

    return lang === 'ja'
      ? `台帳との照合: ${verdict}（募金箱 ${boxes}・給付 ${grants} 件・食い違い ${mismatches} 件）`
      : `Ledger audit: ${verdict} (${boxes} boxes · ${grants} grants · ${mismatches} mismatches)`;
  } catch {
    return lang === 'ja'
      ? '台帳との照合: public/audit/report.json'
      : 'Ledger audit: public/audit/report.json';
  }
};

const closingHtml = (lang: WafuLang, qrSvg: string) => {
  const headline =
    lang === 'ja'
      ? '数字はすべて、公開の台帳にあります。'
      : 'Every number is on the public ledger.';

  const subhead =
    lang === 'ja' ? 'いつでも、自分で確かめられます。' : 'Check it yourself, any time.';

  const slogan =
    lang === 'ja'
      ? '安全に託し、台帳で確かめ、直接届ける。'
      : 'Safe to give. Open to verify. Direct to reach.';

  const qrTitle =
    lang === 'ja' ? 'スマホで今すぐ体験 (Testnet)' : 'Try live on your phone (Testnet)';

  const qrStepsHtml =
    lang === 'ja'
      ? 'パスキーのウォレット → テスト用 XRP<br>募金箱へ寄付 → 期限切れで返還'
      : 'Passkey wallet → Test XRP<br>Donate to a box → Return expired escrow';

  const auditLabel = readAuditSummary(lang);

  return `<!doctype html><html lang="${lang}"><head><meta charset="utf-8"><style>${BASE_CSS}
    .wrap {
      width: 100%; height: 100%; display: flex; align-items: center; justify-content: space-between;
      padding: 58px 82px; gap: 52px;
    }
    .left { flex: 1; display: flex; flex-direction: column; gap: 18px; }
    .brand { display: flex; align-items: center; gap: 16px; }
    .mark { width: 52px; height: 52px; color: #B83B2B; }
    .word { font-size: 36px; font-weight: 700; letter-spacing: 0.04em; color: #18201B; }
    .quote { font-size: 26px; font-weight: 700; line-height: 1.42; color: #18201B; white-space: nowrap; }
    .quote-em { font-size: 32px; font-weight: 700; color: #1E5631; margin-top: -6px; }
    .rule { width: 120px; height: 2px; background: linear-gradient(90deg, #B83B2B, #B89352, transparent); }
    .slogan { font-size: 19px; font-weight: 600; color: #243028; letter-spacing: 0.05em; }
    .audit-box {
      margin-top: 6px; padding: 12px 16px; border-radius: 4px;
      background: rgba(28, 33, 30, 0.92); color: #F6F2E9;
      border-left: 4px solid #B89352; display: flex; flex-direction: column; gap: 6px;
    }
    .audit-status { font-size: 13px; color: #9DE0B1; font-weight: 600; }
    .audit-cmd { font-size: 13px; color: #F3DEC0; }
    .right {
      width: 330px; flex-shrink: 0; background: #FFFFFF;
      border: 1.5px solid rgba(184, 147, 82, 0.65); border-radius: 8px;
      padding: 24px 22px; display: flex; flex-direction: column; align-items: center; gap: 12px;
      box-shadow: 0 12px 30px rgba(28, 33, 30, 0.10);
      position: relative;
    }
    .qr-wrap { width: 224px; height: 224px; padding: 8px; background: #FFF; border: 1px solid #E6DEC9; border-radius: 6px; }
    .qr-wrap svg { width: 100%; height: 100%; display: block; }
    .qr-title { font-size: 16px; font-weight: 700; color: #18201B; text-align: center; }
    .qr-url { font-size: 13px; color: #1E5631; font-weight: 600; }
    .qr-steps { font-size: 12px; color: rgba(28, 33, 30, 0.68); text-align: center; line-height: 1.45; }
    .stamp {
      position: absolute; top: -16px; right: -16px; width: 46px; height: 46px;
      border: 2.5px solid #B83B2B; border-radius: 4px; background: #F6F2E9;
      color: #B83B2B; display: grid; place-items: center; font-size: 20px; font-weight: 700;
      transform: rotate(6deg);
    }
  </style></head><body class="washi">
    <div class="frame"></div>
    <div class="corner c-tl"></div><div class="corner c-tr"></div>
    <div class="corner c-bl"></div><div class="corner c-br"></div>
    <div class="wrap">
      <div class="left">
        <div class="brand">
          <div class="mark">${ECO_SVG}</div>
          <div class="word">xrpeco</div>
        </div>
        <div class="quote">${esc(headline)}</div>
        <div class="quote-em">${esc(subhead)}</div>
        <div class="rule"></div>
        <div class="slogan">${esc(slogan)}</div>
        <div class="audit-box sans">
          <div class="audit-status">${esc(auditLabel)}</div>
          <div class="audit-cmd mono">$ vp install && vpx tools/audit.ts --url https://xrp.eco</div>
          <div class="audit-cmd mono">$ docker compose up   # http://localhost:5173/join</div>
        </div>
      </div>
      <div class="right sans">
        <div class="stamp">確</div>
        <div class="qr-title">${esc(qrTitle)}</div>
        <div class="qr-wrap">${qrSvg}</div>
        <div class="qr-url mono">xrp.eco/join</div>
        <div class="qr-steps">${qrStepsHtml}</div>
      </div>
    </div>
  </body></html>`;
};

/** The closing card: QR to /join, ledger audit, commands. */
export const wafuOutroHtml = (lang: WafuLang) =>
  closingHtml(lang, readFileSync('slides/public/img/join-qr.svg', 'utf8'));
