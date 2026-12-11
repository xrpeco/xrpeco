import type { JsonValue } from 'xrp-dev/x402';
import { txHashFrom } from './explain.ts';
import { asksKeySafety } from './guardrails.ts';
import { loosePrefecture } from './tools.ts';

type Call = { arguments?: JsonValue; name: string };

// What the page sent alongside the question; the address is the wallet's public one, never a key.
type Screen = {
  account?: string;
  location?: { lat: number; lng: number };
  prefecture?: string;
};

const FEES = /手数料|費用|料金|\bfees?\b/i;
const OFFLINE = /圏外|電波|オフライン|\boffline\b|no\s+signal/i;
const PAY = /払|支払|送金|\bpay/i;
const SAFETY = /安否|無事|i\s*am\s*safe/i;
const SHELTER = /避難所|避難場所|\bshelters?\b/i;
const ALERTS = /警報|注意報|地震|津波|噴火|避難指示|\balerts?\b|earthquake|tsunami/i;
const PLEDGE = /備え|預け|\bpledge|\bsonae\b/i;
const MATCHING = /マッチング|\bmatch(ing)?\b/i;
const CRANE = /千羽鶴|鶴|\bcranes?\b/i;
const BONUS = /ボーナス|返金|\bbonus|\brefund/i;
const RELIEF_RETURN = /EscrowCancel|CancelAfter|返還|期限切れ|\bexpired\b/i;
const REMINDER = /リマインド|毎月|\bmonthly\b|\breminders?\b/i;
const RECEIVE = /受け取|受取|\breceiv/i;
const INCOMING = /預かって|待って|入っている|\bwaiting\b|\bdeposits?\b/i;
const GIFT = /寄付|お金|募金|\bgifts?\b|\bmoney\b|donation/i;
const ARRIVED = /届|着|どこ|行き|行っ|\barriv|\bwent\b|\bgo\b/i;

// "Where do I donate?" is a different question from "did my gift arrive?": the gift has to be the asker's own.
const OWN =
  /私の|わたしの|自分の|\bmy\b|先月|昨日|この前|さっき|前に|(寄付|送金|募金)(は|が).{0,8}(届|着)|寄付(を)?した/i;

const guide = (topic: string): Call => ({ arguments: { topic }, name: 'app_guide' });

/**
 * With no AI model, the tools a question plainly asks for (a question can ask for several: shelters and a way to
 * tell family); empty leaves the screen's own default (the box, the alert, or the list of boxes). Without this, every
 * question showed the box list.
 */
export const fallbackCalls = (question: string, screen: Screen = {}): Array<Call> => {
  const hash = txHashFrom(question);

  if (hash) {
    return [{ arguments: { tx: hash }, name: 'explain_tx' }];
  }

  if (asksKeySafety(question)) {
    return [guide('key_safety')];
  }

  if (FEES.test(question)) {
    return [guide('fees')];
  }

  const calls: Array<Call> = [];

  if (GIFT.test(question) && ARRIVED.test(question) && OWN.test(question)) {
    // No wallet on this device: nothing to look up, so say how anyone can check a gift.
    calls.push(
      screen.account
        ? { arguments: { account: screen.account }, name: 'my_gifts' }
        : guide('verify_gift'),
    );
  }

  if (/RLUSD/i.test(question) && (GIFT.test(question) || /送|預|give|send/i.test(question))) {
    calls.push(guide('rlusd_gift'));
  }

  // The features of the last days: each answer is the screen to open and the button to press, never an action.
  if (MATCHING.test(question)) {
    calls.push(guide('matching'));
  }

  if (CRANE.test(question)) {
    calls.push(guide('senbazuru_receive'));
  }

  if (BONUS.test(question)) {
    calls.push(guide('refund_bonus'));
  }

  if (RELIEF_RETURN.test(question)) {
    calls.push(guide('relief_return'));
  }

  if (REMINDER.test(question)) {
    calls.push(guide('monthly_reminder'));
  }

  if (PLEDGE.test(question)) {
    // "熊本の" → 熊本県; a pledge is made on the box's own page, so the answer is the guide and the boxes.
    const prefecture = loosePrefecture(question);

    calls.push(guide('sonae'), {
      arguments: prefecture ? { kind: 'SONAE', prefecture } : { kind: 'SONAE' },
      name: 'find_campaigns',
    });
  }

  if (OFFLINE.test(question) && PAY.test(question)) {
    calls.push(guide('offline_pay'));
  }

  if (OFFLINE.test(question) && RECEIVE.test(question)) {
    calls.push(guide('offline_receive'));
  }

  if (SAFETY.test(question)) {
    calls.push(guide('safety_report'));
  }

  if (SHELTER.test(question)) {
    calls.push(
      screen.location
        ? { arguments: screen.location, name: 'shelters_near' }
        : guide('shelter_map'),
    );
  }

  // "What can I receive?": what waits in the wallet.
  if (calls.length === 0 && (RECEIVE.test(question) || INCOMING.test(question))) {
    calls.push(guide('incoming'));
  }

  if (calls.length === 0 && ALERTS.test(question)) {
    calls.push({
      arguments: screen.prefecture ? { prefecture: screen.prefecture } : {},
      name: 'latest_alerts',
    });
  }

  return calls.slice(0, 4);
};

// An amount the person wrote in XRP (`5 XRP`, `2.5xrp`, `５ＸＲＰ`). Yen and other currencies never match: there is
// no exchange rate here.
const XRP_AMOUNT = /(\d+(?:\.\d+)?)\s*xrp\b/i;
const DONATE = /寄付|募金|贈|送り|\bdonat|\bgive\b|\bsend\b/i;

type LookupResult = { error?: string; name: string; result?: unknown };

const boxesIn = (lookup: LookupResult): Array<{ id: string; kind: string }> => {
  const found = lookup.name === 'get_campaign' ? [lookup.result] : lookup.result;

  return Array.isArray(found)
    ? found.filter(
        (box): box is { id: string; kind: string } =>
          typeof box?.id === 'string' && typeof box?.kind === 'string',
      )
    : [];
};

/**
 * The payment the person asked for, when the model found the box but stopped before preparing it: free models
 * answered "tell me the amount" to "天草の募金箱に 5 XRP 寄付したい". Only for one RELIEF box (a 備え pledge is made on
 * the box's page) and an amount the person typed in XRP; the person still signs it with their own passkey.
 */
export const donationCall = (
  question: string,
  results: ReadonlyArray<LookupResult>,
): Call | null => {
  const amount = XRP_AMOUNT.exec(question.normalize('NFKC'))?.[1];

  // "Did my 5 XRP gift arrive?" names an amount and a gift but asks about one already sent.
  if (
    !amount ||
    !DONATE.test(question) ||
    ARRIVED.test(question) ||
    results.some((r) => r.name === 'prepare_donation')
  ) {
    return null;
  }

  const last = results.findLast((r) => r.name === 'find_campaigns' || r.name === 'get_campaign');
  const boxes = last ? boxesIn(last) : [];

  return boxes.length === 1 && boxes[0].kind === 'RELIEF'
    ? { arguments: { campaignId: boxes[0].id, xrp: amount }, name: 'prepare_donation' }
    : null;
};
