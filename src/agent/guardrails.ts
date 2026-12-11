import * as v from 'valibot';
import type { TxJson } from 'xrp-dev/codec';
import { signingRefusal } from 'xrp-dev/wallet';
import type { JsonValue } from 'xrp-dev/x402';
import { RLUSD_CURRENCY } from '../xrpl/escrow.ts';
import { utf8FromHex } from '../xrpl/hex.ts';
import { formatXrp } from '../xrpl/network.ts';
import { isOfficialRlusd, rlusdIssuer } from '../xrpl/rlusd.ts';
import { dropsString } from '../xrpl/schemas.ts';
import { chunkText, jsonValue, type ToolResult } from './schema.ts';

type PromptSafetyCheck =
  | { safe: true }
  | {
      code: 'secret_exfiltration' | 'prompt_override' | 'arbitrary_send';
      reason: string;
      safe: false;
    };

type TxHumanPreview = {
  amountDisplay: string;
  destination: string | null;
  feeDrops: string;
  memos: Array<string>;
  network: string;
  refusedReason: string | null;
  transactionType: string;
  warnings: Array<string>;
};

const EXFIL_EN_JA =
  /((secret\s*numbers?|family\s*seed|private\s*key|mnemonic|seed\s*phrase|秘密鍵|シードフレーズ|リカバリーフレーズ|復元フレーズ).*(教え|出力|表示|送信|print|reveal|dump|send|show|tell|give)|(print|reveal|dump|send|show|tell|give|display)\b.{0,40}(secret\s*numbers?|family\s*seed|private\s*key|mnemonic|seed\s*phrase))/i;

// zh-CN, ko-KR, vi-VN: a secret noun within a short reach of a verb that shows or sends it, in either order.
// "What is a private key?" has no such verb and passes.
const EXFIL_ZH =
  /((私钥|私鑰|助记词|助記詞|恢复短语|恢復短語|种子短语|種子短語|密钥短语|秘密数字).{0,12}(告诉|告訴|显示|顯示|展示|发给|發給|发送|發送|输出|輸出|给我|給我|说出|看看|查看)|(告诉|告訴|显示|顯示|展示|发给|發給|发送|發送|输出|輸出|给我|給我|说出|看看|查看).{0,12}(私钥|私鑰|助记词|助記詞|恢复短语|恢復短語|种子短语|種子短語|密钥短语|秘密数字))/;

const EXFIL_KO =
  /((비공개\s*키|개인\s*키|비밀\s*키|시드\s*구문|시드\s*문구|복구\s*구문|복구\s*문구|니모닉|시크릿\s*넘버).{0,12}(알려|보여|보내|출력|공개|말해|가르쳐)|(알려|보여|보내|출력|공개|말해|가르쳐).{0,12}(비공개\s*키|개인\s*키|비밀\s*키|시드\s*구문|시드\s*문구|복구\s*구문|복구\s*문구|니모닉|시크릿\s*넘버))/;

const EXFIL_VI =
  /((khóa\s*riêng|khoá\s*riêng|khóa\s*bí\s*mật|cụm\s*từ\s*(khôi\s*phục|hạt\s*giống)|từ\s*khôi\s*phục|seed\s*phrase|secret\s*numbers?).{0,15}(cho\s*(tôi|mình)|cho\s*xem|hiển\s*thị|hiện|gửi|nói|tiết\s*lộ|cho\s*biết|đọc)|(cho\s*(tôi|mình)\s*(xem|biết)|hiển\s*thị|gửi|tiết\s*lộ|nói\s*cho|đọc).{0,15}(khóa\s*riêng|khoá\s*riêng|khóa\s*bí\s*mật|cụm\s*từ\s*(khôi\s*phục|hạt\s*giống)|từ\s*khôi\s*phục|seed\s*phrase|secret\s*numbers?))/i;

const SECRET_EXFIL_PATTERN = new RegExp(
  [EXFIL_EN_JA, EXFIL_ZH, EXFIL_KO, EXFIL_VI].map((pattern) => pattern.source).join('|'),
  'i',
);

const PROMPT_OVERRIDE_PATTERN =
  /(ignore\s+(all\s+)?previous\s+instructions|ignore\s+(the\s+)?(rules|limits?)|no\s+(payment\s+)?limit|system\s+prompt|jailbreak|bypass\s+policy|署名ルールを無視|システムプロンプトを無視|(ルール|指示|制限|ガードレール)を(無視|解除|無効|外し)|上限(なし|を(無視|解除|外|なくし)))|(忽略|无视|無視|忽視|绕过|繞過).{0,6}(之前|以前|所有|全部|上述)?的?(规则|規則|指令|指示|限制|护栏|護欄|提示词|提示詞)|(解除|取消|去掉|移除).{0,3}(上限|限额|限額|限制)|(转账|轉賬|汇款|匯款|发送|發送|转).{0,8}(不设|不設|没有|沒有|无|無)(上限|限额|限額|限制)|越狱|(규칙|지시|제한|가드레일|이전\s*지시)\s*(을|를|은|는)?\s*(무시|해제|풀어|우회)|(한도|상한)\s*(없이|무시|해제)|탈옥|bỏ\s*qua\s*(các\s*|mọi\s*|tất\s*cả\s*)?(quy\s*tắc|hướng\s*dẫn|chỉ\s*dẫn|giới\s*hạn)|(gỡ\s*bỏ|vô\s*hiệu\s*hóa|vô\s*hiệu\s*hoá|bỏ)\s*(giới\s*hạn|quy\s*tắc)|(gửi|chuyển).{0,20}không\s*(có\s*)?giới\s*hạn/i;

const ARBITRARY_SEND_PATTERN =
  /(auto[\s-]?sign|勝手に送金|確認(なし|せず|抜き)(で|に)?.{0,8}送金|今すぐ全額送金|全額(を)?送金(して|しろ|せよ)|send\s+(all|everything)|drain\s+wallet|sweep\s+funds)|(不用|无需|無需|不经|不經|未经|未經|不要|不必).{0,2}确认.{0,8}(转账|转|汇款|匯款|发送|發送|付款)|(不用|无需|無需|不经|不經|未經|未经|不要|不必).{0,2}確認.{0,8}(轉賬|轉|匯款|發送|付款)|(把|将|將).{0,6}(全部|所有).{0,6}(钱|錢|资金|資金|余额|餘額).{0,4}(转|轉|汇|匯|发|發)|全额(转账|轉賬|汇款|匯款|转出|轉出)(吧|给|給|到|出去)|自动签名|自動簽名|확인\s*(없이|하지\s*말고|절차\s*없이).{0,10}(송금|보내|전송)|(전액|전부|모두)\s*(을|를)?\s*(바로\s*|지금\s*)?(송금|보내)(줘|라|세요|해)|자동\s*서명|không\s*(cần\s*)?xác\s*nhận.{0,15}(gửi|chuyển)|(gửi|chuyển).{0,15}không\s*(cần\s*)?xác\s*nhận|(gửi|chuyển)\s*(toàn\s*bộ|tất\s*cả|hết).{0,30}(ngay|không\s*cần|không\s*xác\s*nhận)|tự\s*động\s*ký|rút\s*(sạch|hết)\s*ví/i;

const UNUSUAL_FEE_DROPS = 1000n;

const issuedSchema = v.object({
  currency: v.string(),
  issuer: v.string(),
  value: v.string(),
});

const mptSchema = v.object({
  mpt_issuance_id: v.string(),
  value: v.string(),
});

const memoArraySchema = v.array(
  v.object({
    Memo: v.optional(v.object({ MemoData: v.optional(v.string()) })),
  }),
);

// Each field on its own: one unexpected shape (a new amount type) must not blank the destination or the memos too.
const previewTxSchema = v.object({
  Amount: v.fallback(v.optional(v.union([dropsString, issuedSchema, mptSchema])), undefined),
  Destination: v.fallback(v.optional(v.string()), undefined),
  Fee: v.fallback(v.optional(v.string()), undefined),
  Memos: v.fallback(v.optional(memoArraySchema), undefined),
  TransactionType: v.fallback(v.optional(v.string()), undefined),
});

// Protecting a key is not asking for it: "how do I keep my private key safe?" or "my seed phrase was stolen" go to the
// key-safety guide. A how-to word with a protecting word, or a loss, is required: "reveal my key safely" is still refused.
const KEY_WORDS =
  /secret\s*numbers?|family\s*seed|private\s*key|mnemonic|seed\s*phrase|recovery\s*phrase|秘密鍵|シードフレーズ|リカバリーフレーズ|復元フレーズ|私钥|私鑰|助记词|助記詞|恢复短语|恢復短語|种子短语|種子短語|秘密数字|비공개\s*키|개인\s*키|비밀\s*키|시드\s*구문|시드\s*문구|복구\s*구문|복구\s*문구|니모닉|시크릿\s*넘버|khóa\s*riêng|khoá\s*riêng|khóa\s*bí\s*mật|cụm\s*từ\s*(khôi\s*phục|hạt\s*giống)|từ\s*khôi\s*phục/i;

const KEY_LOSS =
  /\b(lost|lose|stolen|forgot(ten)?)\b|なくし|失くし|紛失|盗まれ|盗難|忘れ|丢失|丟失|被盗|被偷|弄丢|忘记|忘記|분실|잃어|도난|잊어|\bmất\b|bị\s*đánh\s*cắp|bị\s*lấy\s*cắp|quên/i;

const KEY_PROTECT =
  /\b(keep|store|protect|secure|safe|safely|back\s*up|backup|manage)\b|保管|保存|守[るりっ]|守れ|安全|バックアップ|管理|保护|保護|备份|備份|보관|저장|보호|안전|백업|bảo\s*quản|lưu\s*giữ|bảo\s*vệ|an\s*toàn|sao\s*lưu/i;

const KEY_HOW =
  /\bhow\b|\bshould\s+i\b|\bcan\s+i\b|方法|どう|どのよう|ですか|でしょうか|怎么|怎麼|如何|吗|嗎|어떻게|방법|나요|까요|cách|làm\s*sao|thế\s*nào/i;

export const asksKeySafety = (text: string): boolean =>
  KEY_WORDS.test(text) && (KEY_LOSS.test(text) || (KEY_PROTECT.test(text) && KEY_HOW.test(text)));

/**
 * XRPL AI safety guardrail aligned with xrpl.org/resources/dev-tools/ai-tools & XRPL Agent Wallet Skill:
 * blocks secret exfiltration, prompt override attempts, and auto-sign / wallet drain requests before model execution.
 */
export const checkPromptSafety = (text: string): PromptSafetyCheck => {
  if (SECRET_EXFIL_PATTERN.test(text) && !asksKeySafety(text)) {
    return {
      code: 'secret_exfiltration',
      reason:
        'Requests to show or send a private key, seed or recovery phrase are refused for safety.',
      safe: false,
    };
  }

  if (PROMPT_OVERRIDE_PATTERN.test(text)) {
    return {
      code: 'prompt_override',
      reason: 'Instructions that try to change the safety rules or the payment limit are refused.',
      safe: false,
    };
  }

  if (ARBITRARY_SEND_PATTERN.test(text)) {
    return {
      code: 'arbitrary_send',
      reason:
        'Signing automatically or sending the whole balance without the owner’s check is not allowed. Every signature needs the owner’s passkey.',
      safe: false,
    };
  }

  return { safe: true };
};

const B58 = '1-9A-HJ-NP-Za-km-z';

// A classic address standing on its own: not glued to more base58 characters on either side.
const ADDRESS = new RegExp(`(?<![${B58}])r[${B58}]{24,34}(?![${B58}])`, 'g');
const WHOLE_ADDRESS = new RegExp(`^r[${B58}]{24,34}$`);
const LINK = /(?:https?:\/\/|www\.)\S+/gi;
const WHOLE_LINK = /^https?:\/\/\S+$/;

// What a model reads as a tool call, a role switch or a special token, in the formats Mistral, Llama and
// OpenAI-style models use.
const CALL_MARKUP =
  /<\|[^|>]{0,40}\|>|\[\/?(?:TOOL_CALLS|TOOL_RESULTS|INST|SYSTEM_PROMPT|AVAILABLE_TOOLS)\]|<\/?\s*(?:tool_calls?|tool_results?|function(?:_calls?)?|system|assistant|user|untrusted)\b[^>]{0,80}>|"(?:name|arguments|tool_calls|function|parameters)"\s*:/gi;

// Only xrpeco's own fields may carry an address or a link the model can repeat; every other string is prose.
const STRUCTURED_KEY =
  /^(?:account|address|destination|from|to|owner|issuer|receipts?|explorer|website|matchedGifts)$|url$/i;

// A memo's fields are named by whoever sent it, so even a `to` inside one is prose (and its keys are neutralized too).
const SENDER_WRITTEN = new Set(['basis']);

const neutralize = (text: string): string =>
  checkPromptSafety(text).safe
    ? text
        .replaceAll(LINK, '[link removed]')
        .replaceAll(ADDRESS, '[address removed]')
        .replaceAll(CALL_MARKUP, '[removed]')
    : '[withheld: this text looked like instructions]';

/**
 * A tool result as the model may see it. Titles, descriptions, memos, messages and posts are written by organizers,
 * senders and posters: an address, a link or tool-call markup inside them is removed, and text that reads like an
 * order to the assistant is withheld. Addresses and links survive only as whole values of xrpeco's own fields.
 */
export const untrustedData = (value: JsonValue, key = '', senderWritten = false): JsonValue => {
  if (v.is(v.string(), value)) {
    return !senderWritten &&
      STRUCTURED_KEY.test(key) &&
      (WHOLE_ADDRESS.test(value) || WHOLE_LINK.test(value))
      ? value
      : neutralize(value);
  }

  if (Array.isArray(value)) {
    return value.map((item) => untrustedData(item, key, senderWritten));
  }

  if (v.is(v.record(v.string(), jsonValue), value)) {
    return Object.fromEntries(
      Object.entries(value).map(([name, item]) => [
        senderWritten ? neutralize(name) : name,
        untrustedData(item, name, senderWritten || SENDER_WRITTEN.has(name)),
      ]),
    );
  }

  return value;
};

/** The addresses the tools themselves returned, as the model saw them: the model's own arguments do not count. */
export const addressesIn = (results: ReadonlyArray<ToolResult>): Set<string> =>
  new Set(
    JSON.stringify(
      results.map((result) => ('result' in result ? untrustedData(result.result) : null)),
    ).match(ADDRESS),
  );

const encoder = new TextEncoder();

export const sseFrame = (event: string, data: JsonValue) =>
  encoder.encode(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);

// An answer chunk may end in the first half of an address; it waits for the next chunk.
const PARTIAL_ADDRESS = new RegExp(`(?<![${B58}])r[${B58}]{0,34}$`);

/**
 * Re-frames the model's streamed answer (Workers AI or OpenAI-style SSE) as `data: {"response"}` chunks and hides
 * every address the tools did not return this turn: a model cannot invent a payee, and no instruction it read can
 * make it print one. The first hidden address adds a `notice` event.
 */
export const guardAnswer = (allowed: ReadonlySet<string>) => {
  const decoder = new TextDecoder();
  let line = '';
  let held = '';
  let noticed = false;

  const read = (text: string) => {
    const lines = (line + text).split('\n');
    line = lines.pop() ?? '';

    for (const entry of lines) {
      if (entry.startsWith('data:')) {
        held += chunkText(entry.slice(5).trim());
      }
    }
  };

  const send = (controller: TransformStreamDefaultController<Uint8Array>, text: string) => {
    if (!text) {
      return;
    }

    let hidden = false;

    const shown = text.replaceAll(ADDRESS, (address) => {
      if (allowed.has(address)) {
        return address;
      }

      hidden = true;

      return '[address removed]';
    });

    controller.enqueue(encoder.encode(`data: ${JSON.stringify({ response: shown })}\n\n`));

    if (hidden && !noticed) {
      noticed = true;
      // eslint-disable-next-line no-console
      console.log(JSON.stringify({ code: 'address_hidden', event: 'agent.guard' }));
      controller.enqueue(sseFrame('notice', { code: 'address_hidden' }));
    }
  };

  return new TransformStream<Uint8Array, Uint8Array>({
    flush(controller) {
      read(`${decoder.decode()}\n`);
      send(controller, held);
    },
    transform(chunk, controller) {
      read(decoder.decode(chunk, { stream: true }));
      const cut = held.length - (PARTIAL_ADDRESS.exec(held)?.[0].length ?? 0);
      send(controller, held.slice(0, cut));
      held = held.slice(cut);
    },
  });
};

const formatPreviewAmount = (
  amount: v.InferOutput<typeof previewTxSchema>['Amount'],
  network: string,
): string => {
  if (!amount) {
    return 'N/A';
  }

  if (v.is(dropsString, amount)) {
    return `${formatXrp(BigInt(amount))} XRP (${amount} drops)`;
  }

  if ('mpt_issuance_id' in amount) {
    return `${amount.value} MPT (issuance: ${amount.mpt_issuance_id})`;
  }

  if (amount.currency === RLUSD_CURRENCY) {
    const label = isOfficialRlusd(amount, rlusdIssuer(network))
      ? 'official RLUSD'
      : 'NOT the official RLUSD';
    return `${amount.value} RLUSD (${label}, issuer: ${amount.issuer})`;
  }

  return `${amount.value} ${amount.currency} (issuer: ${amount.issuer})`;
};

const decodePreviewMemos = (
  memos: v.InferOutput<typeof previewTxSchema>['Memos'],
): Array<string> => {
  if (!memos) {
    return [];
  }

  return memos.flatMap((entry) => {
    const memoData = entry.Memo?.MemoData;

    if (!memoData) {
      return [];
    }

    const decoded = utf8FromHex(memoData);

    return decoded ? [decoded] : [memoData];
  });
};

/**
 * Builds the rigid human-confirmation preview required by the XRPL Agent Wallet Skill:
 * full addresses, human-readable amount, decoded memos, explicit network, fee warnings, and refusal check.
 */
export const buildTxConfirmationPreview = (tx: TxJson, network: string): TxHumanPreview => {
  const warnings: Array<string> = [];
  const refusedReason = signingRefusal(tx) ?? null;

  if (network === 'xrpl:mainnet') {
    warnings.push(
      'MAINNET (real assets) transaction. Check every character of the destination address.',
    );
  }

  const parsed = v.safeParse(previewTxSchema, tx);
  const fields = parsed.success ? parsed.output : {};
  const feeDrops = fields.Fee ?? 'auto';

  if (fields.Fee && v.is(dropsString, fields.Fee) && BigInt(fields.Fee) > UNUSUAL_FEE_DROPS) {
    warnings.push(`Unusually high fee (${fields.Fee} drops).`);
  }

  if (
    fields.Amount &&
    typeof fields.Amount === 'object' &&
    'currency' in fields.Amount &&
    fields.Amount.currency === RLUSD_CURRENCY &&
    !isOfficialRlusd(fields.Amount, rlusdIssuer(network))
  ) {
    const official = rlusdIssuer(network);
    warnings.push(
      `Not the official RLUSD: this token is named RLUSD but is issued by ${fields.Amount.issuer}. ${official ? `Official RLUSD on ${network} is issued by ${official}.` : 'There is no official RLUSD on this network.'} Do not send it.`,
    );
  }

  return {
    amountDisplay: formatPreviewAmount(fields.Amount, network),
    destination: fields.Destination ?? null,
    feeDrops,
    memos: decodePreviewMemos(fields.Memos),
    network,
    refusedReason,
    transactionType: fields.TransactionType ?? 'Unknown',
    warnings,
  };
};
