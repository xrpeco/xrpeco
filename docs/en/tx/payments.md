# Payments and donations

> English translation of [payments.md](../../tx/payments.md). The Japanese file is the source; where they differ, it wins.

Flows of the transactions that move money outside escrows: donations, the refund bonus, offline payments, payment channels, delegation, payouts and spending reports, batches, refunds and refills, and the testnet faucet. The common rules are in [transactions.md](../transactions.md), and the diagrams read as described in [Transaction flows](../transactions.md#transaction-flows).

## Payment (donation)

```mermaid
sequenceDiagram
  actor D as Donor
  participant A as App
  participant L as XRPL ledger
  opt Box or donor uses RLUSD (when the account has no trust line yet)
    A->>L: TrustSet (official RLUSD issuer, default limit 100000)
    Note over A,L: Fee: submitting account / Reserve: 1 object on submitting account (freed when removed at 0 balance)
  end
  D->>A: Choose the amount and purpose (and paying asset if converting, also covers agent prepare_donation and curated directPayment)
  opt Paying in another asset, delivered as XRP or official RLUSD
    A->>L: ripple_path_find for the cheapest route
    L-->>A: Route and quote
    Note over A: SendMax = quote +1%. DeliverMin and partial payment are never set
  end
  A->>L: autofill, then simulate (a refusal here stops before signing)
  A-->>D: Confirm the amount and destination (mainnet only)
  D->>A: Sign with the passkey
  A->>L: submit and wait for the result (Payment)
  L-->>A: tesSUCCESS. Anything else throws (for example tecPATH_PARTIAL, tecPATH_DRY)
  Note over D,L: Fee: donor / Reserve: no new object (activating an unfunded destination requires at least 1 XRP base reserve)
```

Code: `src/xrpl/gift.ts` (`giftPayment`), `src/xrpl/rlusd.ts` (`rlusdGiftPayment`), `src/xrpl/escrow.ts` (`trustSetRlusdTx`), `src/campaign/donation.ts`, `src/xrpl/rlusdQuote.ts`, `src/directory/curated.ts` (`directPayment`), `src/agent/tools.ts` (`prepareDonationTool`), `src/xrpl/send.ts`.

## Refund bonus

```mermaid
sequenceDiagram
  actor S as Sponsor
  actor D as Early Sonae donor
  participant L as XRPL ledger
  S->>L: CheckCreate, 8 at a time in a Batch (INDEPENDENT, Destination donor, Memo bonus)
  Note over S,L: Fee: sponsor (paid once on outer Batch) / Reserve: 1 Check object per bonus held on sponsor (freed on Cash or Cancel)
  alt Cashed before expiration
    D->>L: CheckCash (donor's key, Amount equals SendMax)
    Note over D,L: Fee: donor / Reserve: Check deletion frees 1 object on sponsor
  else Deadline passes
    S->>L: CheckCancel (8 at a time in a Batch)
    Note over S,L: Fee: submitter (sponsor, or anyone after expiry) / Reserve: Check deletion frees 1 object on sponsor
  end
```

Code: `src/campaign/bonus.ts` (`bonusCheckTx`, `checkCashTx`, `checkCancelTx`), `src/campaign/ui/BonusPanel.tsx`, `src/ui/Receivables.tsx`.

## Offline payment

```mermaid
sequenceDiagram
  actor P as Payer
  actor M as Shop
  participant L as XRPL ledger
  P->>L: While online, TicketCreate (5 tickets)
  Note over P,L: Fee: payer / Reserve: 1 object per Ticket held on payer (5 tickets = 1 XRP, freed one by one on use)
  Note over P: Offline, sign Payment (XRP, RLUSD, or MPT, Sequence 0, Ticket, Fee 100 drops or 1,000 drops when congested, no LastLedgerSequence)
  P-->>M: Show the signed transaction as a QR code
  Note over M: Verify signature, destination, asset, cap (20 XRP / 100 RLUSD / 100,000 MPT), and Ticket not yet used on this device. Balance is not visible
  M->>M: Accept and show "The signature is valid. The balance is unknown until the network is back" with the per-payment cap
  M->>L: Submit once signal returns (from either payer's device or shop's)
  Note over P,L: Fee: payer (the signed Fee, relaying shop pays nothing) / Reserve: consumed Ticket frees 1 object on payer on both tes and tec
  alt Balance is sufficient
    L-->>M: tesSUCCESS
  else Balance is short
    L-->>M: tecUNFUNDED_PAYMENT. Fee and Ticket are consumed
  else Same Ticket was already used
    L-->>M: tefNO_TICKET or tefPAST_SEQ. Check the ledger outcome
  end
  opt Reclaim reserve from an unused, unsigned Ticket
    P->>L: AccountSet (Sequence 0, TicketSequence, Memo void)
    Note over P,L: Fee: payer / Reserve: frees 1 unused Ticket object on payer
  end
```

Code: `src/xrpl/offline.ts` (`ticketCreateTx`, `ticketCancelTx`, `buildOfflinePayment`, `buildOfflineRlusdPayment`, `buildOfflineMptPayment`, `paymentRequestUri`, `checkOfflinePayment`, `flushOutbox`), `src/xrpl/ledgerRules.ts` (`refreshBaseFee`, `offlineFeeNear`), `src/ui/PayPrepare.tsx`, `src/ui/OfflineFeeSelect.tsx`, `src/ui/OfflineAccepted.tsx`, `pages/pay.tsx`, `pages/receive.tsx`.

- Shop QR: when the shop enters an amount, it shows `xrpl:<address>?amount=<XRP>` (`paymentRequestUri`), and the payer's screen reads the amount with `parseXrplAddress` (`src/xrpl/schemas.ts`), so nothing is typed. Without an amount it is the address alone. Only XRP amounts can be entered.
- Fee: `Fee` cannot change after signing. While online, the app reads the base fee from `FeeSettings` and `open_ledger_fee` from the `fee` method, and keeps the larger on the device (`refreshBaseFee`). Congestion shows as open-ledger fee escalation, not as a base-fee change (xrpl.org Transaction Cost). Testnet answers `BaseFee` as a hex string and mainnet `BaseFeeDrops` as a decimal string. A failed `fee` read uses the base fee alone; a failed `FeeSettings` read keeps the last value. Once the kept fee is at least half of `OFFLINE_FEE` (100 drops), that is `OFFLINE_FEE_WARN_DROPS` (50 drops), the pay screen defaults to the congestion preset `OFFLINE_FEE_CONGESTED` (1,000 drops) and warns. The payer can pick either before signing. The monitoring report (`rulesWarnings`) shows `offline_fee_near` from the base fee only.
- After acceptance: both the shop and the payer see "It is sent when one of you has signal again with this app open. If the payer has too little or this offline payment was already used, it bounces and shows as Bounced." A payment that bounces for a short balance (a `tec` result such as `tecUNFUNDED_PAYMENT`) is recorded in a ledger, so it still uses the Ticket and the fee (xrpl.org Transaction Results). A payment whose Ticket was already used (`tefNO_TICKET`) is not recorded and costs no fee.
- Shop check: a carried transaction whose `Fee` exceeds `OFFLINE_FEE_MAX_DROPS` (1,000 drops) is refused with `fee_too_high`, so the app does not relay a payment that would burn the payer's XRP in fees.

What a resend decides (`sent`, `bounced` and so on) is in the diagram in [architecture.md](../architecture.md#device-holdings-box-and-resending).

## Payment channel

```mermaid
sequenceDiagram
  actor P as Payer
  actor M as Shop (receiver)
  participant L as XRPL ledger
  P->>L: PaymentChannelCreate (deposit, Destination shop, channel public key, SettleDelay 3 or 7 days, CancelAfter 30 days)
  Note over P,L: Fee: payer / Reserve: 1 PaymentChannel object + deposited XRP held on payer (freed on channel close)
  loop Each offline payment
    Note over P: Sign the running total with the channel key (off-ledger)
    P-->>M: Hand over the signature as a QR code (eco:claim:...)
  end
  alt The shop has signal
    M->>L: PaymentChannelClaim (running total and signature)
  else The shop is offline too
    M->>M: Sign PaymentChannelClaim on a Ticket made earlier (Sequence 0, no LastLedgerSequence)
    M-->>L: Anyone with signal submits it from the QR (whichever arrives first goes through)
  end
  L-->>M: Paid to the shop up to the running total
  Note over M,L: Fee: shop / Reserve: channel stays open so payer keeps the 1 object reserve
  opt Close or reclaim the channel
    alt Payer closes it (before expiry)
      P->>L: PaymentChannelClaim tfClose (closes after the 3- or 7-day SettleDelay, returning remainder)
    else Shop closes it
      M->>L: PaymentChannelClaim tfClose (closes at once, returning remainder)
    else CancelAfter has passed
      Note over P,L: Even after the deadline the channel stays on the ledger, and the funds and the reserve do not move
      P->>L: PaymentChannelClaim (the screen's Close / reclaim. PaymentChannelFund has the same effect)
      L-->>P: The ledger sees the expiry, closes the channel and the unspent XRP returns
    end
    Note over P,L: Fee: sender / Reserve: once closed, frees 1 object and unspent XRP on payer
  end
```

Code: `src/xrpl/paychan.ts` (`paymentChannelCreateTx`, `paymentChannelClaimTx`, `paymentChannelCloseTx`, `exportChannelBackup`, `restoreChannelBackup`), `src/xrpl/offline.ts` (`buildOfflineChannelClaim`), `src/ui/ChannelCard.tsx`, `pages/receive.tsx`.

- The counterparty address can be scanned from a QR.
- A channel with neither `CancelAfter` nor `Expiration` (made by another wallet) also shows the payer a `tfClose` button (closes after `SettleDelay`).
- `SettleDelay` is chosen at creation: 3 days (`DEFAULT_SETTLE_DELAY_SECONDS`) or 7 days (`LONG_SETTLE_DELAY_SECONDS`). With 7 days the shop can stay offline longer, but the payer also waits 7 days to close and reclaim. `stale_cache`, where the shop refuses new payments, counts from the channel's own `SettleDelay` minus a 1-day margin.
- The running totals and key nonces signed for channels (`eco:paychan-nonces`) are not in the paper wallet backup. The channel card shows one `eco:paychan-backup:…` line, and pasting it on another device merges it (a running total only goes up). The line alone moves no money.
- A signed running total is recorded as paid before the shop scans it: the shop may already hold the QR, so the next claim must not sign below it. While the total is above the channel's ledger `Balance`, the channel row shows "Signed, not yet received on the ledger" with the amount and a "Show the last code again" button. The last QR per channel is kept in `eco:paychan-last-claim`. If the shop did not scan it, show the same QR again instead of signing a new one.
- There is no double-spend risk only when both hold. (1) Claims are cumulative, and the ledger accepts only a claim above the amount delivered so far (xrpl.org PaymentChannelClaim). The shop's device keeps the highest claim it accepted and refuses one that is not higher than it and than the ledger's balance (`checkChannelClaim` in `src/xrpl/paychan.ts`, reason `not_higher`). That memory is per device, so two devices of one shop do not share it. (2) The shop redeems before the channel expires (`CancelAfter` or `Expiration`) or is closed (xrpl.org PayChannel). The app refuses claims on a channel within one day of its expiry (`REDEEM_MARGIN_SECONDS`).
- The shop's `PaymentChannelClaim` can also be signed on a Ticket, and the check on carried transactions (`checkOfflinePayment`) and the outbox accept it. Only a claim signed by the channel destination is accepted (`not_destination`), and one with `LastLedgerSequence` is refused.

## Delegation (DelegateSet)

```mermaid
sequenceDiagram
  actor O as Organizer
  actor S as Staff member
  participant L as XRPL ledger
  O->>L: DelegateSet (allows the staff member Payment only)
  Note over O,L: Fee: organizer / Reserve: 1 Delegate object held on organizer (freed when revoked with empty list)
  S->>L: Payment (Account organizer, Delegate staff member)
  Note over S,L: Fee: staff member (funds leave organizer) / Reserve: 0 objects. Payments of 100 XRP+ or half balance+ prompt a second check
  O->>L: DelegateSet (empty list to revoke)
  Note over O,L: Fee: organizer / Reserve: Delegate deletion frees 1 object on organizer
```

A `DelegateSet` that grants anything other than Payment is refused by the signing check.

Code: `src/xrpl/delegate.ts` (`delegateSetTx`, `delegatedPaymentTx`), `src/xrpl/keys.ts`, `src/ui/Delegation.tsx`.

## Payout and spending report

```mermaid
sequenceDiagram
  actor O as Box organizer (passkey of the box wallet)
  actor P as Payee
  participant S as Server (/api/challenge and campaign.postUpdate)
  participant L as XRPL ledger
  participant DB as D1
  O->>L: Payment (from the box to the payee, XRP or RLUSD, no dedicated Memo)
  Note over O,L: Fee: box (the staff member when one delegated through DelegateSet sends it) / Reserve: no new object
  L-->>P: Reaches the payee
  O->>S: GET /api/challenge for a one-time challenge
  O->>O: Sign campaign.postUpdate and the box id with the box wallet
  O->>S: Body, payment hashes (up to 10), photo, signed proof, login session
  S->>S: Check the owner, the challenge being consumed, and the signing address matching the box
  loop Each cited hash
    S->>L: Read the tx
    alt Validated, and a successful payment from this box
      L-->>S: Confirmed
    else Not found, from another box, or not a payment
      S-->>O: Refuse with 400 (no report is kept)
    else Not validated yet, or the ledger cannot be read
      S-->>O: Answer 500 to try again later
    end
  end
  S->>S: Pin the signed report to IPFS (if it fails, crons/_reports.ts pins it later from the signature in D1)
  S->>DB: Save the body, hashes, signature (proof) and, when pinned, the CID in campaign_update, and broadcast live
  Note over S,DB: The box page checks each report's signature against the box account and ties each cited payment to the ledger payment, in its own currency
```

Code: `src/fate/server.ts` (`campaign.postUpdate`, `requirePayout`), `src/campaign/proofName.ts` (`reportSignature`), `src/campaign/payout.ts` (`spendingPayouts`, `citeChoices`), `crons/_reports.ts`, `src/campaign/ui/SpendingTimeline.tsx`.

## Batch

```mermaid
sequenceDiagram
  participant A as App
  participant L as XRPL ledger
  A->>A: Build the inner transactions (Fee 0, SourceTag, consecutive Sequence)
  A->>L: Send the outer Batch with one signature (2 to 8 transactions)
  Note over A,L: Fee: submitting account pays on outer Batch (baseFee * (2 + sum of inner units)) / Reserve: changes per applied inner tx
  alt ALL_OR_NOTHING (donation batches, matching slots)
    L-->>A: Either all of them arrive or none does
  else INDEPENDENT (refund bonuses, Sonae release, voucher clawback)
    L-->>A: Those that apply stay. failures are kept per inner transaction
  end
  A->>L: Look up each inner hash (not found means it was not applied)
```

Code: `src/xrpl/batch.ts` (`buildBatch`, `submitBatch`, `sendInBatches`), `src/xrpl/send.ts`.

## Refunds, revocations, and demo refills (`control`)

```mermaid
sequenceDiagram
  participant O as Submitting account (refunder / issuer / mock household)
  participant L as XRPL ledger
  alt Cooperative refund
    O->>L: Payment (Memo control action=refund, originalTxHash, reason)
    Note over O,L: Fee: refunder / Reserve: 0 objects
  else Revoking a credential (fraud, duplicate, or demo reset)
    O->>L: CredentialDelete (issuer deletes, demo reset adds Memo control action=revoke)
    Note over O,L: Fee: issuer / Reserve: frees 1 object on whoever holds it (issuer before Accept, holder after Accept)
  else Demo RLUSD refill (testnet only, when no relief Escrow is open)
    O->>L: Payment RLUSD (mock household to donor layer, Memo control action=refill)
    Note over O,L: Fee: mock household / Reserve: 0 objects
  end
```

Code: `src/xrpl/control.ts` (`refundPaymentTx`, `revokeCredentialTx`), `src/relief/ui/ReliefFraudControls.tsx`, `src/demo/reset.ts` (`resetCredentialTx`), `src/demo/ops.ts` (`refillDemo`).

## Testnet faucet funding and demo account setup

```mermaid
sequenceDiagram
  actor U as User (or staff)
  participant S as Server (/api/faucet, /api/relief-demo)
  participant D as Distributor account (XRPL_FAUCET_SEED)
  participant F as Public testnet faucet
  participant L as XRPL ledger
  U->>S: POST /api/faucet (Turnstile check, atomic D1 reservation for address, IP, and daily caps)
  alt Distributor balance below 50 XRP
    S->>F: Request 1000 XRP refill for distributor account
    S-->>U: 503 refilling (retry shortly)
  else Ready to drip
    D->>L: Payment 25 XRP (Destination user address)
    Note over D,L: Fee: distributor / Reserve: activates recipient with 1 XRP base reserve (0 new objects on distributor)
    S-->>U: Return transaction hash
  end
  opt Demo account activation and sample seed (testnet staff action)
    S->>F: Activate missing demo accounts
    S->>L: TrustSet (official RLUSD on donors & households) plus sample gifts, pledges, shop credentials, DIDSet (prodSeed)
    Note over S,L: Fee and Reserve: each demo account pays its own fees and holds its own TrustLine, Escrow, Credential, and DID reserves
  end
```

Code: `src/xrpl/faucet.ts` (`grantTestXrp`, `fundFromPublicFaucet`), `routes/api/faucet.ts`, `src/demo/ops.ts` (`openDemoAccounts`), `src/demo/prodSeed.ts`.

The order in which `POST /api/faucet` refuses, and what happens until it pays.

```mermaid
flowchart TD
  A["POST /api/faucet (address, after Turnstile passes)"] --> N{"On testnet and XRPL_FAUCET_SEED is set"}
  N -->|no| X0["404 or 503"]
  N -->|yes| G{"This address was already given a drip (a faucet_grant row exists)"}
  G -->|yes| X1["409 already_granted"]
  G -->|no| F{"The account is already on the ledger with 10 XRP or more"}
  F -->|yes| X2["409 already_funded"]
  F -->|no| I{"This IP has had 20 or more drips today (IP_DRIPS)"}
  I -->|yes| X3["429 ip_cap"]
  I -->|no| D{"200 or more drips in total today (DAILY_DRIPS)"}
  D -->|yes| X4["429 daily_cap"]
  D -->|no| R["Reserve a row in one statement that keeps the address primary key and the daily and IP caps (INSERT OR IGNORE)"]
  R -->|"cannot reserve (a concurrent request got there first)"| X5["Refuse with the reason at that moment: already_granted, ip_cap, daily_cap"]
  R -->|reserved| B{"The distributor balance is 50 XRP or more"}
  B -->|no| X6["Undo the reservation, ask for a refill and answer 503 refilling"]
  B -->|yes| P["Send a 25 XRP Payment and write the hash into the row"]
  P --> OK["Return the hash. On a timeout the reservation stays so the same address is never paid twice"]
```

## Offline payment rules

### How Tickets are used

Per xrpl.org's Tickets, a Ticket can be used once, and although several candidate transactions may use the same Ticket, consensus validates only one of them. An account may hold 250 at most, each holding a 0.2 XRP owner reserve. xrpeco signs with `Sequence: 0` and `TicketSequence`, leaves out `LastLedgerSequence`, and caps each payment. That matches what Tickets are for: transactions sent later, in any order.

A QR signed on a Ticket has no expiry. Anyone can relay it until it is used.

Offline, the shop can check neither the payer's balance nor whether the Ticket is still unused. The ledger lets a Ticket through only once, but the shop learns the outcome only when it is back online and sends. The per-payment cap keeps that loss small. The caps of 20 XRP, 100 RLUSD and 100,000 MPT are app limits, not ledger rules.

### Why not payment channels alone

- `PaymentChannelCreate`'s `Amount` is XRP (drops) only (xrpl.org PaymentChannelCreate). It cannot carry RLUSD, vouchers (MPT) or a proxy claim (`EscrowFinish`).
- The destination is fixed at creation, so it is useless for a shop met for the first time after the network is gone.
- Each shop needs XRP set aside in advance, which ties money up when no one knows where it will be spent.

So both are used: Tickets for unknown counterparties, RLUSD and vouchers, and proxy claims; payment channels for large or repeated payments at a regular shop (no double spend as long as the shop redeems before the channel expires or closes and accepts claims on one device; see [Payment channel](#payment-channel)). The shop screen, the fee and channel handling are in [Offline payment](#offline-payment) and [Payment channel](#payment-channel).
