import { RELEASE_SCALE } from '../disaster/quake.ts';
import { OWNER_RESERVE_DROPS } from '../xrpl/account.ts';
import { formatXrp } from '../xrpl/network.ts';
import {
  OFFLINE_MAX_DROPS,
  OFFLINE_MAX_MPT,
  OFFLINE_MAX_RLUSD_MICRO,
  TICKET_BATCH,
} from '../xrpl/offline.ts';
import { formatMicro } from '../xrpl/rlusd.ts';

const RELEASE_LABEL = new Map([
  [50, '5強'],
  [55, '6弱'],
  [60, '6強'],
  [70, '7'],
]);

// How-to answers live here, not in the system prompt: the prompt is resent on every model call, a guide only when asked.
export const GUIDE = {
  family_safety: {
    how: 'Add family and friends on /contacts (kept on this device, only their addresses are sent) to see their latest safety reports and board posts. /board has public posts near you; a post written offline is sent when signal returns.',
    path: '/contacts',
  },
  fees: {
    how: `xrpeco takes no fee: giving, opening a box, safety reports, the board, the map and calls are free (a video call through the relay may add an optional tip). What you pay is the XRP Ledger's own network fee on each transaction, usually 10 drops (0.00001 XRP), and none of it goes to xrpeco; an offline payment sets 100 drops (0.0001 XRP). Some things also hold a reserve that stays yours: ${TICKET_BATCH} Tickets for offline payments lock 1 XRP until used, a stamp-book page holds 0.2 XRP.`,
    path: '/give',
  },
  rlusd_gift: {
    how: "A gift in RLUSD (a dollar stablecoin) is sent from the box's own page, only to boxes that opened an RLUSD trust line; it is not prepared in this chat, which prepares XRP gifts only. RLUSD and XRP are never added together on a box.",
    path: '/directory',
  },
  give_basket: {
    how: 'On /give pick up to 8 donation boxes and give to all of them with one passkey confirmation: either every box receives its share or none does.',
    path: '/give',
  },
  hanko: {
    how: 'Every donation box you give to presses a stamp into your stamp book (判子帳) on /hanko. The book is read from the public ledger, so anyone can check it, and any book can be looked up by its address.',
    path: '/hanko',
  },
  offline_pay: {
    how: `While you still have signal, open /pay and press 'Add ${TICKET_BATCH} payments' under 'Get ready for no signal'. It sets aside ${formatXrp(OWNER_RESERVE_DROPS * BigInt(TICKET_BATCH))} XRP of your balance as a deposit (not a fee; ${formatXrp(OWNER_RESERVE_DROPS)} XRP comes back as each one is used). With no signal: scan the receiver's code, enter at most ${formatXrp(OFFLINE_MAX_DROPS)} XRP, ${formatMicro(OFFLINE_MAX_RLUSD_MICRO)} RLUSD, or ${OFFLINE_MAX_MPT.toLocaleString('en-US')} MPT voucher units, sign with your passkey and show the QR. It settles when either of you is back online; until then the receiver sees it as Pending.`,
    path: '/pay',
  },
  offline_receive: {
    how: "Open /receive and use 'Scan a signed payment' on the payer's QR. The signature is checked on the device without signal and the payment shows as Pending; it is sent to the ledger by itself when you are back online (on /wallet, the unsent list has a 'Send now' button). A payment the ledger refuses shows as Bounced: you did not receive it.",
    path: '/receive',
  },
  matching: {
    how: "On a box's page, the 'Matching gifts' card shows what a sponsor locked for that box. After you give at least one unit to the box, press 'Release the match for my gift' there and confirm with your passkey; each unit can only ever go to that box, and units never released go back to the sponsor. A sponsor presses 'Lock matching units' on the same card. Nothing is released or sent without a passkey confirmation.",
    path: '/directory',
  },
  senbazuru_receive: {
    how: `A thank-you crane (千羽鶴) is received by the donation box, not by the donor. Once the box's spending report cites a payout the ledger shows leaving the box, the box owner presses 'Receive the thank-you crane' in the box page's 'Thank-you crane' section and confirms with the box's passkey: xrpeco checks the ledger itself, issues the credential to the box's account, and the box accepts it in the same step (it then holds a ${formatXrp(OWNER_RESERVE_DROPS)} XRP reserve on the box). Only the box's own wallet can ask. If accepting was interrupted, the same section shows 'Accept the crane'. A donor gets no crane: their stamp for that box shows 'Report verified' in the stamp book (/hanko).`,
    path: '/directory',
  },
  refund_bonus: {
    how: "Once a disaster box's deadline has passed, its page shows an 'Early-pledge bonus' panel. If you were among the earliest pledgers, a bonus Check waits there: press 'Receive the bonus' and confirm with your passkey. Nothing is sent to you automatically; an unclaimed Check expires and the sponsor cancels it. (This is a bonus for 備え pledgers, not the return of an expired relief grant.)",
    path: '/directory',
  },
  relief_return: {
    how: "Each relief grant is an escrow the donor locked on the ledger with a deadline (CancelAfter). After it the ledger refuses any payout, and an EscrowCancel sends the money back to the donor's own account that locked it, never to anyone else. Anyone may send that EscrowCancel and pays only the network fee: on /relief an expired row has a button to return it with your own wallet, and a server job returns whatever is still waiting one to two minutes after the deadline. The row then shows it as returned, with its transaction.",
    path: '/relief',
  },
  monthly_reminder: {
    how: "On /give choose the boxes and the amount, then press 'Remind me monthly with these boxes' and pick the day of the month. A notification arrives that day and opens those boxes; you sign the gift yourself, nothing is sent automatically. Press 'Stop the reminder' there to turn it off.",
    path: '/give',
  },
  incoming: {
    how: "On /wallet, 'Deposits waiting for you' lists escrows others locked for your address, with the date each can be released and the date it returns to the sender; the same page lists your offline Tickets and the unsent list ('Send now'). Bonus Checks and thank-you cranes wait on the page of the box they came from.",
    path: '/wallet',
  },
  open_box: {
    how: "Organizers sign in, create a wallet, then open a box on /new: title, purpose, RELIEF (takes gifts now) or SONAE (pledges for the next quake, with a prefecture). The wallet's signature proves it owns the receiving address. Spending reports and named payees appear on the box page.",
    path: '/new',
  },
  proxy: {
    how: 'For family or neighbors without a phone: on /proxy you sign a safety report for them, pay for a relative, or print a paper voucher one shop can redeem. You sign with your own key and it shows as done on their behalf.',
    path: '/proxy',
  },
  safety_report: {
    how: 'On /anpi choose Safe, Need help or Evacuated and add a short note; your passkey signs it, also without signal. It is posted when you get signal, and anyone who scans its QR can carry it and post it. Nobody can change it without breaking your signature.',
    path: '/anpi',
  },
  shelter_map: {
    how: 'The /map page shows designated evacuation shelters (GSI data) by hazard around you. Your location stays on the device.',
    path: '/map',
  },
  sonae: {
    how: `A 備え募金 (SONAE) box takes pledges before a disaster: your XRP is locked in an escrow on the ledger in your name. When an earthquake of 震度${RELEASE_LABEL.get(RELEASE_SCALE)} or more hits the box's prefecture, xrpeco publishes the release key and the organizer collects it. Not released within a year, you cancel it on /wallet and get it back. The trust left: xrpeco holds the release key until then.`,
    path: '/directory',
  },
  vouchers: {
    how: 'A standalone voucher program issues vouchers (an MPT token) to residents who hold a 罹災証明 credential; shops holding a shop credential accept them and the program pays them back in XRP. Look a program up on /vouchers; vouchers you hold show on /wallet.',
    path: '/vouchers',
  },
  key_safety: {
    how: 'Your wallet key is not on any server, and xrpeco, this chat and the AI never see it or hold it: it is unlocked on your own device by your passkey each time you sign. Never show it, send it or type it anywhere, to anyone, even someone who says they are from xrpeco. Keep the backup (the Secret Numbers shown once on /wallet) on paper in a safe place; if you lost it or think someone saw it, open /wallet and move your funds to a new wallet.',
    path: '/wallet',
  },
  wallet: {
    how: 'Create a wallet on /wallet: a passkey on this device unlocks the key each time you sign, also without signal. No server holds it. Back up the Secret Numbers shown once; without them a lost device means lost funds.',
    path: '/wallet',
  },
  verify_gift: {
    how: "Every gift is a payment on the public XRP Ledger. A box page lists each gift and payout with its transaction, and the organizer's spending reports link their receipts. Give me a transaction hash (or open its receipt page) to check it; your stamp book (判子帳) also lists the boxes you gave to.",
    path: '/directory',
  },
} as const;

type GuideTopic = keyof typeof GUIDE;

// SAFETY: Object.keys of a literal declared `as const` with no other keys is exactly its key union.
export const GUIDE_TOPICS = Object.keys(GUIDE) as Array<GuideTopic>;
