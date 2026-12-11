import { fbs } from 'fbtee';
import * as v from 'valibot';
import type { Step } from './chatState.ts';

export const href = v.pipe(v.string(), v.regex(/^https?:\/\//));

// What a tool returns, as far as the page shows it with no model to put it in words.
export const facts = {
  app_guide: v.object({ how: v.string(), topic: v.string(), url: href }),
  explain_tx: v.object({
    amount: v.nullable(v.string()),
    from: v.string(),
    to: v.nullable(v.string()),
    what: v.string(),
  }),
  get_campaign: v.object({
    donors: v.nullish(v.number()),
    kind: v.string(),
    paidOutXrp: v.nullish(v.string()),
    place: v.nullish(v.string()),
    prefecture: v.nullish(v.string()),
    receivedXrp: v.nullish(v.string()),
    title: v.string(),
    url: href,
  }),
  latest_alerts: v.object({
    alerts: v.array(
      v.object({
        publishedJst: v.nullable(v.string()),
        severity: v.string(),
        title: v.string(),
        url: v.string(),
      }),
    ),
    more: href,
  }),
  my_gifts: v.object({
    gifts: v.array(
      v.object({ box: v.string(), date: v.nullable(v.string()), receipt: href, xrp: v.string() }),
    ),
    rlusdGifts: v.optional(
      v.array(
        v.object({
          box: v.string(),
          date: v.nullable(v.string()),
          receipt: href,
          rlusd: v.string(),
        }),
      ),
      [],
    ),
  }),
  shelters_near: v.object({
    map: href,
    shelters: v.array(v.object({ address: v.string(), km: v.number(), name: v.string() })),
  }),
};

export const FACT_TOOLS = new Set(Object.keys(facts));

// The guides are English tool data for the model; with no model the page words the common ones itself, in the page
// language, and the rest keep the English text.
export const guideSummary = (topic: string): string | null => {
  switch (topic) {
    case 'family_safety':
      return fbs(
        'Add your family on the contacts page to see their safety reports.',
        'Agent guide summary: follow family safety reports',
      );
    case 'fees':
      return fbs(
        'xrpeco charges no fee. Only the ledger’s tiny network fee applies (about 0.00001 XRP per payment).',
        'Agent guide summary: fees',
      );
    case 'offline_pay':
      return fbs(
        'You can pay with no signal. While you still have signal, get ready on the payment page. Without signal, scan the receiver and show your QR.',
        'Agent guide summary: paying without signal',
      );
    case 'safety_report':
      return fbs(
        'Open the safety page, choose “Safe”, “Need help” or “Evacuated”, and add a short note. It is sent when you have signal again.',
        'Agent guide summary: tell family you are safe',
      );
    case 'shelter_map':
      return fbs(
        'The map page shows the evacuation shelters around you. Your location stays on your phone.',
        'Agent guide summary: shelters on the map',
      );
    case 'key_safety':
      return fbs(
        'Your key is not on any server and nobody here ever sees it: your passkey unlocks it on your own device. Never show or send it to anyone. Keep the backup on paper in a safe place. If it was lost or seen by someone, move your funds to a new wallet on the wallet page.',
        'Agent guide summary: keeping the wallet key safe',
      );
    case 'sonae':
      return fbs(
        'A 備え pledge: your XRP is locked in your name before a disaster. If a strong earthquake hits that area it goes to the box; if not, it returns to you after a year.',
        'Agent guide summary: a SONAE pledge',
      );
    case 'matching':
      return fbs(
        'Open a donation box and find “Matching gifts”. After you give, press “Release the match for my gift” and confirm with your passkey. Nothing is sent without your confirmation.',
        'Agent guide summary: matching gifts',
      );
    case 'senbazuru_receive':
      return fbs(
        'The donation box receives the thank-you crane. When its spending report is confirmed on the ledger, the box owner presses “Receive the thank-you crane” on the box page and confirms with the box’s passkey; only the box’s own wallet can ask. Donors see “Report verified” on their stamp in the stamp book.',
        'Agent guide summary: the box receives a thank-you crane',
      );
    case 'refund_bonus':
      return fbs(
        'When a disaster box’s deadline has passed, look for “Early-pledge bonus” on its page. If a bonus is waiting for you, press “Receive the bonus” and confirm with your passkey.',
        'Agent guide summary: early-pledge refund bonus',
      );
    case 'relief_return':
      return fbs(
        'After a relief grant’s deadline the ledger refuses any payout, and an EscrowCancel sends the money back to the donor that locked it. Anyone can send it: on the relief page an expired row has a button to return it with your own wallet.',
        'Agent guide summary: how an expired relief grant goes back to its donor',
      );
    case 'monthly_reminder':
      return fbs(
        'On the give page, choose the boxes and amount and press “Remind me monthly with these boxes”. You get a notification each month and sign the gift yourself. To stop it, press “Stop the reminder” there.',
        'Agent guide summary: monthly give reminder',
      );
    case 'incoming':
      return fbs(
        'Open the wallet page: “Deposits waiting for you” lists what others locked for you. Bonuses and cranes wait on the page of the box they came from.',
        'Agent guide summary: what is waiting for you',
      );
    case 'offline_receive':
      return fbs(
        'On the receive page, scan the payer’s QR. The payment waits as “Pending” and arrives by itself when you have signal again; the wallet page has “Send now”.',
        'Agent guide summary: receive with no signal',
      );
    case 'rlusd_gift':
      return fbs(
        'A gift in RLUSD (a dollar stablecoin) is made on the donation box’s own page, not in this chat. This chat prepares XRP gifts only.',
        'Agent guide summary: RLUSD gifts are made on the box page',
      );
    case 'verify_gift':
      return fbs(
        'Every gift is a public payment. Open a donation box to see each gift, or tell me a transaction number to check it.',
        'Agent guide summary: check a gift',
      );
    default:
      return null;
  }
};

// What a no-model answer says, for reading aloud: the page-language summaries of the guides it shows.
export const guidesSpoken = (steps: ReadonlyArray<Step>) =>
  steps
    .flatMap((step) => {
      const guide =
        step.result && 'result' in step.result
          ? v.safeParse(facts.app_guide, step.result.result)
          : null;

      return guide?.success ? [guideSummary(guide.output.topic) ?? ''] : [];
    })
    .filter(Boolean)
    .join(' ');

// The line under a campaign's link: what kind of box, where, and what it has received so far.
export const campaignMeta = (box: {
  kind: string;
  place?: string | null;
  prefecture?: string | null;
  receivedXrp?: string | null;
}) =>
  [box.kind, box.place ?? box.prefecture, box.receivedXrp ? `${box.receivedXrp} XRP` : null]
    .filter(Boolean)
    .join(' · ');
