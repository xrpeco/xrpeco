# Escrows

> English translation of [escrow.md](../../tx/escrow.md). The Japanese file is the source; where they differ, it wins.

xrpeco's escrows come in four kinds, by use. Each has a `Condition` (`PREIMAGE-SHA-256`) and a `CancelAfter`, and none sets `FinishAfter`. What separates the kinds is who holds the fulfillment and when it is handed over, so each trusts a different party. The rules common to all transactions and the Memo shapes are in [transactions.md](../transactions.md), and each transaction's fields in [Meaning of each transaction](../transactions.md#meaning-of-each-transaction). The diagrams read as described in [Transaction flows](../transactions.md#transaction-flows).

## The four kinds

| Kind                  | Creator → destination                            | Asset        | Condition                                 | Where the fulfillment lives                                                                                 | `CancelAfter`                                                       | Who sends the finish                                                                           |
| --------------------- | ------------------------------------------------ | ------------ | ----------------------------------------- | ----------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------- |
| Sonae pledge          | Donor → donation box                             | XRP or RLUSD | One per box, shared by every pledge to it | D1 `campaign.fulfillment`, hidden until an intensity 6-lower quake or a drill releases it                   | 365 days after creation                                             | The box organizer (Batch of 8); after release, anyone who knows it                             |
| Disaster relief grant | Fund (national, prefectural, global) → household | RLUSD        | One per grant                             | Not stored; derived per grant from a server secret (`RELIEF_DEMO_SEED`)                                     | Demo 180, 120 and 60 s; full length (`fullTerm`) 30, 14 and 7 days  | The household, a proxy holding `ECO_DAIRI`, or whoever carries an offline proxy's signed claim |
| Matching donation     | Sponsor → donation box                           | XRP          | One per unit                              | Not stored; derived per unit from an HMAC with `MATCH_SECRET`, and handed out once per ledger-verified gift | The box deadline, or a set number of days (30 by default on screen) | The donor whose gift filled the unit                                                           |
| Paper voucher         | Sender → shop                                    | XRP          | One per voucher                           | Only the sender's device (`eco:proxy-vouchers`) and the paper voucher; the server takes no part             | 7, 30 or 90 days (`VOUCHER_DAYS`)                                   | The shop                                                                                       |

The four stay apart because the holder of the fulfillment and the condition for handing it over differ. A Sonae pledge publishes a fulfillment kept in D1 when a quake hits. Relief grants and matching units store no fulfillment, and check different things before handing one out (statutory rules for a grant, a gift on the ledger for a unit). The paper voucher never touches the server. The transaction builders (`src/xrpl/escrow.ts`) and the screen that reclaims expired escrows (`src/ui/Receivables.tsx`) are shared by all four.

Not escrows: an agreed refund is a `Payment` (Memo `control`), the refund bonus for early donors is a `Check`, and the regional voucher (MPT) does not set `tfMPTCanEscrow` and is never escrowed.

## Common rules

- Combinations: xrpl.org's EscrowCreate fixes the allowed combinations of `FinishAfter`, `Condition` and `CancelAfter` in a table. A condition with no expiry is not among them. xrpeco uses "Conditional with expiration" (`Condition` and `CancelAfter`).
- `PREIMAGE-SHA-256` is the only condition type (xrpl.org EscrowFinish). From a 32-byte preimage xrpeco builds the condition `A0258020<SHA-256>810120` and the fulfillment `A0228020<preimage>` (`src/xrpl/condition.ts`).
- An `EscrowFinish` puts the fulfillment on the ledger for anyone to read, so no condition is used for two escrows. The exception is the Sonae pledge, which shares one per box so that they release together. The destination is fixed to the box at creation, so a known fulfillment can only send the money to the box.
- Fee: an `EscrowFinish` with a fulfillment costs "330 drops plus another 10 drops for every 16 bytes in size of the preimage" (at a 10-drop base fee, xrpl.org EscrowFinish). A 32-byte fulfillment counts as 35 basic transactions (`finishFeeUnits`). An online send reads `fee`'s `open_ledger_fee` just before sending and pays `Fee = max(finishFee, 35 × open_ledger_fee)` (`src/xrpl/send.ts`, the same count as a Batch's inners). `finishFee` assumes a 15-drop base, 525 drops (at least 500 drops). An offline-signed claim cannot read the ledger, so it pays this value, or 980 drops at an assumed 28-drop base when the proxy expects a busy ledger (`buildOfflineClaim`'s `congested`). 980 drops stays under the 1000-drop cap a relayer accepts (`OFFLINE_FEE_MAX_DROPS`).
- Building: online and offline claims both build their `EscrowFinish` with the one `escrowFinishTx` (`src/xrpl/escrow.ts`). The offline one has the same function add `Sequence: 0`, `TicketSequence` and `CredentialIDs`, and sets `Fee` to `finishFee`.
- Who may send: anyone may send `EscrowFinish`, but if the destination has `DepositAuth` on, only the destination itself or an account it preauthorized gets through (xrpl.org Deposit Authorization). Anyone may send `EscrowCancel` once `CancelAfter` has passed, and the money goes back to the creator (for the RLUSD exception, see the next item). The deadline is judged by the close time of the previous ledger. Once that time is past `CancelAfter`, a finish fails with `tecNO_PERMISSION` and a cancel goes through.
- `DepositAuth` on older households: so that only a proxy can send their claims, older and low-signal households turn on `DepositAuth` and preauthorize holders of `ECO_DAIRI` (`setUpProxyClaims` in `src/relief/ledger.ts`). In exchange, the account refuses every `Payment` from a sender it did not preauthorize: gifts from family or neighbours, RLUSD, vouchers and offline payments all fail (xrpl.org Deposit Authorization, "Precise Semantics"). The gate protects little on its own. An `EscrowFinish` can only pay the destination fixed at creation, so a stranger holding the claim code can only deliver the household's own money early. It stays because the demo shows the ledger refusing a claimer without the credential (`tecNO_PERMISSION`). In production, give each household a separate account that only receives relief, or preauthorize the other expected senders (the voucher issuer, family) with `DepositPreauth`.
- RLUSD (XLS-85): an escrow can be created only while the issuer has `lsfAllowTrustLineLocking` set. The issuer itself cannot create one, and the creator needs an RLUSD trust line. If the creator's or the destination's line is frozen at creation (individual, global or deep freeze), the create fails with `tecFROZEN`. If the destination has no trust line, the finish creates one only when the issuer does not require authorization and the finish is sent by the destination itself. Sent by anyone else, it fails with `tecNO_LINE`, and it cannot push the destination's line over its limit (`tecLIMIT_EXCEEDED`). Only a deep freeze stops a finish; `EscrowCancel` goes through under any freeze. A cancel follows the same line rule: if the creator deleted its line, only a cancel sent by the creator recreates it, and one sent by anyone else (the keeper, for example) fails with `tecNO_LINE`. If the issuer sets a transfer fee (`TransferRate`), the rate at creation is stored and taken from the amount at finish (or the current rate, if lower). The testnet RLUSD issuer sets no transfer fee and requires no authorization (`account_info`). Sources: XLS-85, and rippled's `EscrowHelpers.h`, `EscrowFinish.cpp` and `EscrowCancel.cpp` (https://github.com/XRPLF/rippled/tree/develop/src/libxrpl/tx/transactors/escrow).

## Sonae fund

```mermaid
sequenceDiagram
  actor D as Donor
  actor O as Box organizer
  participant S as Server
  participant L as XRPL ledger
  D->>L: EscrowCreate (XRP or RLUSD, Condition, CancelAfter, Memo sonae)
  Note over D,L: Fee: donor / Reserve: 1 Escrow object held on donor (freed by EscrowFinish or EscrowCancel)
  Note over D,L: Even for RLUSD, the box needs no RLUSD trust line when the deposit is made. A line the issuer froze (not only a deep freeze) blocks the deposit with tecFROZEN
  Note over S: The release answer (fulfillment) is made when the box is created and is not shown until release
  alt Earthquake of intensity 6 lower or above, or release by drill
    S->>S: Record the release in D1 and show the answer on the box page
    S->>L: The verifier account issues ECO_KAIHO to the box (CredentialCreate, "Pledge release" in credentials.md)
    O->>L: EscrowFinish, 8 at a time in a Batch (INDEPENDENT, no Memo)
    L-->>O: Those that apply stay. failures are reported one by one
    Note over O,L: Fee: box organizer (plus fulfillment finishFee) / Reserve: frees 1 object on each donor whose Escrow finishes. For RLUSD, if the box has no line, the ledger creates it in this transaction and the box holds that 1 object (0.2 XRP)
  else Not released and the deadline passes
    D->>L: EscrowCancel (the donor takes back their own deposit, no Memo)
    Note over D,L: Fee: donor / Reserve: Escrow deletion frees 1 object on donor
  end
```

Code: `src/campaign/ui/SonaePanel.tsx`, `src/fate/server.ts`, `crons/_quake.ts`, `src/xrpl/escrow.ts` (`escrowCreateTx`, `escrowFinishTx`, `escrowCancelTx`).

The release decision (`matchQuake`) is in the diagram in [architecture.md](../architecture.md#sonae-and-release-on-earthquake).

## Disaster relief: receiving a payout

```mermaid
sequenceDiagram
  participant D as Donor accounts (state, prefectures, international)
  participant S as Server
  participant H as Household
  participant P as Proxy
  participant L as XRPL ledger
  S->>S: Compute each layer's amount from the statute rules and create the Condition
  loop Per layer
    D->>L: EscrowCreate RLUSD (Destination household, CancelAfter, Memo relief)
  end
  Note over D,L: Fee: each donor / Reserve: 1 Escrow object held on donor (freed on Finish or Cancel, demo signs on server, testnet only)
  S-->>H: Hand over the claim code (answer)
  Note over H,L: The destination of EscrowFinish is fixed to the household at creation. Anyone holding the claim code can send it, and the money reaches the household (for older households, DepositAuth lets through only the household itself and holders of ECO_DAIRI)
  alt Household claims directly
    H->>L: EscrowFinish (answer, Memo release)
    Note over H,L: Fee: household (plus finishFee) / Reserve: Escrow deletion frees 1 object on donor
  else Elderly or low-signal household claims through proxy
    P->>L: EscrowFinish (answer, ECO_DAIRI in CredentialIDs, Memo release)
    Note over P,L: Fee: proxy (plus finishFee) / Reserve: Escrow deletion frees 1 object on donor
  end
  L-->>H: Refused (tec) if CancelAfter has passed. Otherwise delivered to the household
```

Code: `src/relief/engine.ts` (`buildDisbursementEscrows`, `buildClaimTx`), `src/relief/ledger.ts` (`createGrantEscrows`, `claimGrant`, `claimByProxy`), `src/xrpl/escrow.ts`.

The `relief` memo's fields (`buildDisbursementEscrows`, 1 KB at most):

| Field                 | Content                                                                                                                                   |
| --------------------- | ----------------------------------------------------------------------------------------------------------------------------------------- |
| `act`                 | The ward's Support Act Order ground                                                                                                       |
| `damage`, `plan`      | Certificate class and rebuild plan                                                                                                        |
| `donor`, `yen`, `use` | Donor, the layer's amount in yen, use shown                                                                                               |
| `event`, `zone`       | Disaster and ward                                                                                                                         |
| `person`              | The resident ID's commitment keyed with the server secret (`RELIEF_DEMO_SEED`) (older grants: `govHash`)                                  |
| `orc`                 | SHA-256 of the AI damage oracle's attestation (`/api/relief-oracle`); absent on grants made before it, which Verify shows as NOT RECORDED |

The `/api/relief-ledger` actions (who signs what) and the checks before escrows are created are in the diagrams in [architecture.md](../architecture.md#four-layers-of-disaster-relief), and how amounts are decided is in [architecture.md](../architecture.md#statute-based-payment-rules).

Before proxy claims are set up (`setUpProxyClaims`, `src/relief/ledger.ts`), the household's RLUSD trust line is read. A finish sent by a proxy does not create the line (XLS-85), so without one nothing is set up and `/api/relief-ledger` answers 409 `no_trust_line`, asking for the household's own `TrustSet` (`NoTrustLineError`). Demo accounts get the line when they are opened (`openDemoAccounts`, `src/demo/ops.ts`).

The app stops, before sending, the claims it can already tell the ledger would refuse. A grant past its deadline becomes `expired_ready` (`escrowsFromAccountTx`, `src/relief/ledger.ts`), and `/api/relief-ledger` refuses to claim a grant that is not `escrowed` with 409 `not_claimable`. A proxy claim (`claimByProxy`) is sent only with an accepted, unexpired `ECO_DAIRI`. An offline proxy claim stops expired grants with `isClaimExpired` (`src/relief/offlineClaim.ts`) before it is signed, and reads only the household's `DepositPreauth` entries granted through the `ECO_DAIRI` credential (`AuthorizeCredentials`) to sign with. A claim valid when signed can still pass its deadline, or its credential's, before the relayer submits it; the ledger then refuses it and the fee and the Ticket are consumed ([offline claim](#disaster-relief-offline-claim)). The relief screen offers only "Claim via proxy" on the row of an older or low-signal household (`escrowRowAction`, `src/relief/ui/EscrowMonitorTable.tsx`). For a household with `DepositAuth` on (older or low-signal), the ledger refuses with `tecNO_PERMISSION` a claim from an account that is neither the household itself nor a holder of the credential. For other households anyone holding the claim code can send it, and the money reaches the household.

## Disaster relief: offline claim

```mermaid
sequenceDiagram
  actor P as Proxy (offline)
  participant R as Relayer (with signal)
  participant L as XRPL ledger
  P->>L: While online, TicketCreate (5 tickets)
  Note over P,L: Fee: proxy / Reserve: 1 object per Ticket held on proxy (freed one by one on use)
  Note over P: Offline, sign EscrowFinish (Sequence 0, Ticket, CredentialIDs, no LastLedgerSequence)
  P->>R: Hand over the signed transaction as a QR code
  R->>L: Submit the signed transaction unchanged
  Note over P,L: Fee: proxy (plus finishFee, relayer pays nothing) / Reserve: Ticket reserve freed regardless of tes/tec, donor Escrow reserve freed on tesSUCCESS
  alt Within the deadline and credential is still valid
    L-->>R: tesSUCCESS. Delivered to the household
  else Expired or credential revoked
    L-->>R: Refused with tec. The fee and the Ticket are consumed
  end
```

Code: `src/relief/offlineClaim.ts` (`prepareOfflineClaim`, `buildOfflineClaim`), `src/xrpl/offline.ts` (`ticketCreateTx`).

## Disaster relief: returning expired payouts

```mermaid
sequenceDiagram
  participant K as Return keeper (minutely cron)
  participant L as XRPL ledger
  participant A as Anyone (for example a visitor wallet)
  K->>L: Read donor escrows and check whether any are 60 seconds past CancelAfter
  loop Expired payouts (up to 20 a run, 8 at a time)
    K->>L: EscrowCancel in a Batch (INDEPENDENT, Memo return, reason expired). A single one is sent alone, without a Batch
  end
  L-->>K: Returns to the donor (the ledger accepts it once the previous ledger closed after CancelAfter, the keeper waits 60 seconds, so 1–2 minutes after the deadline)
  Note over K,L: Fee: submitter (keeper or anyone; a Batch's outer pays 2 base fees plus the inners' fees) / Reserve: Escrow deletion frees 1 object on the originating donor
  Note over A,L: Anyone can send the same EscrowCancel. Visitors can send from their own wallet right after CancelAfter
  A->>L: EscrowCancel (expired escrow)
```

- The ledger accepts `EscrowCancel` only once the close time of the most recently closed ledger is later than `CancelAfter` (xrpl.org EscrowCancel). A cancel sent at the wall-clock deadline can still fail (`tecNO_PERMISSION`). The row button sends without waiting, "return all" waits 10 seconds and the keeper 60 seconds (`KEEPER_GRACE_SECONDS`).
- The Batch is INDEPENDENT, so each inner transaction has its own result. One failure does not stop the rest (xrpl.org Batch: 2 to 8 inners, each with `Fee` `"0"`; the outer fee is 2 base fees plus the inners' fees).
- `tecNO_TARGET` means the escrow is already gone, which happens when a visitor returned it first. The keeper counts it as returned, not as a failure.
- The cron logs the hash and result of each return. The page's "Return all expired" names only the escrows that could not be returned, with the donor and the result code.

Code: `crons/relief.ts`, `src/relief/ledger.ts` (`cancelExpiredGrants`), `src/relief/engine.ts` (`buildReclaimTx`), `src/xrpl/batch.ts` (`sendInBatches`, `submitBatch`), `src/xrpl/escrow.ts` (`escrowCancelTx`, `canCancelEscrow`).

## Disaster relief: grant receipts (DynamicNFT)

```mermaid
sequenceDiagram
  participant C as Minutely cron (only in a minute that returned nothing)
  participant F as Donor fund account
  participant L as XRPL ledger
  C->>L: Read the three donor funds' account_nfts and their newest account_tx page
  alt A grant without a receipt
    F->>L: NFTokenMint (Flags tfMutable only, NFTokenTaxon 0x524350, URI xrpeco:relief:locked:<EscrowCreate>)
  else A receipt still locked whose escrow was claimed or returned
    F->>L: NFTokenModify (same NFTokenID, URI xrpeco:relief:claimed or returned:<EscrowCreate>:<EscrowFinish or EscrowCancel>)
  end
  Note over F,L: Fee: the donor fund / Reserve: 0.2 XRP per NFTokenPage of the donor fund (up to 32 NFTs a page)
```

- The donor fund that created the escrow mints the receipt and keeps it. The receipt is the fund's own public record on the ledger of where each grant went; the escrow is what moves the money. A holder can always burn its own NFT (xrpl.org NFTokenBurn), so a check reads the escrow transactions.
- Nobody else holds it. An NFT reaches another account only through an offer that account accepts with `NFTokenAcceptOffer` (xrpl.org NFTokenMint, `Destination`). An offer nobody accepts keeps 0.2 XRP of its creator's reserve each (xrpl.org NFT Reserve Requirements).
- Without `tfTransferable` it moves only to or from the issuer (xrpl.org Non-Transferable Tokens), so the fund could still hand it on through an offer of its own. Keeping it is the app's policy, not a ledger rule: the app never offers it. Only the issuer, or an account the issuer authorized, may send `NFTokenModify`, and only for an NFT minted with `tfMutable` (xrpl.org NFTokenModify). DynamicNFT is enabled on testnet (`feature` RPC: `enabled: true`).
- A URI is at most 256 bytes (xrpl.org NFTokenMint). A receipt's URI is `xrpeco:relief:<locked|claimed|returned>:<EscrowCreate hash>[:<EscrowFinish or EscrowCancel hash>]`: 85 bytes while locked, 151 once claimed, 152 once returned.
- It sends only in a minute when the keeper returned nothing and the damage oracle did not call the model. At most 2 sends a run (one send uses about 12 of the Worker's 50 subrequests), one per donor fund, oldest first. It signs while holding `ESCROW_SLOT`, as escrow creation does, so it never takes a grant's Sequence.
- No double mint: it sends with the Sequence of the ledger it read the receipts from. Another run that read the same ledger uses the same Sequence, so one of the two is refused `tefPAST_SEQ`. The refused run reads the ledger again and sends once more only if the write is still owed.
- Grants made before 2026-12-09 00:00 (JST) get none. It reads only each donor fund's newest 200 transactions, so older grants and settlements are not seen.
- View: `GET /api/relief-receipts` (`?escrow=<EscrowCreate hash>` for one). It returns each receipt's current state, the URIs it carried (mint and rewrites) and its explorer NFT page (`https://testnet.xrpl.org/nft/<NFTokenID>`).

On testnet (two grants to one household):

- National fund: [NFT](https://testnet.xrpl.org/nft/0010000002E422FF81034F8BA8979A23169C8407ACDCA1581F95A9AC0003B061). [`NFTokenMint`](https://testnet.xrpl.org/transactions/21523413B0A70F0BA4D7B61C06FB84FCDBD49048572938ED1E7B9701C33873A9) (locked) → expired, [`EscrowCancel`](https://testnet.xrpl.org/transactions/36219E23D4EC8AED663330E2F19ECB0D331720AA24782EA5D79C68F78C242EDA) → [`NFTokenModify`](https://testnet.xrpl.org/transactions/9D422F6AF729B95CEFCE605FFE461DCE1EA29DB7A9423EE3415268B4A6EE0164) (returned).
- Prefectures' fund: [NFT](https://testnet.xrpl.org/nft/001000006CF3BB249C231B2E65220F2E5EBA39194DC829FF7B0D6C500003B065). [`NFTokenMint`](https://testnet.xrpl.org/transactions/8CF51FC7953DA6C47119EE5C7B80348981341F7043FC0D98D9EAEEE432AA9470) (locked) → the household's [`EscrowFinish`](https://testnet.xrpl.org/transactions/C2C782EB81D865FE0BA2B1BF662F07A2E4B8AF6E10A6E2927E5ECA16572E7B76) → [`NFTokenModify`](https://testnet.xrpl.org/transactions/CB365A5D221B62237C28F3231AF4B2EFBC93C6B02DC2CD76BBA3FAD9BD593A33) (claimed).

Code: `crons/relief.ts`, `src/relief/receipts.ts` (`syncReceipts`, `readReceiptBook`), `routes/api/relief-receipts.ts`.

## Matching donations

```mermaid
sequenceDiagram
  actor S as Sponsor
  actor D as Donor
  participant O as Box (organizer)
  participant A as App (/api/match)
  participant L as XRPL ledger
  S->>A: Send the number of units and receive a Condition per unit
  A-->>S: Conditions are derived from the server secret
  S->>L: EscrowCreate, 8 at a time in a Batch (ALL_OR_NOTHING, Memo match, Destination box)
  Note over S,L: Fee: sponsor (paid once on outer Batch) / Reserve: 1 Escrow object per unit held on sponsor (freed on Finish or Cancel)
  D->>L: XRP Payment to the box (the donation)
  D->>A: Send the hash of the donation(s) for one unit (up to 12)
  A->>L: Check the unit's Escrow and the donation(s) on the ledger (to the box, XRP, validated, same donor, not from the organizer side, meets unit amount)
  A-->>D: Answer (fulfillment)
  D->>L: EscrowFinish (answer, Memo match gifts with donation hashes)
  L-->>O: The unit's XRP reaches the box (the organizer sends nothing and only receives)
  Note over D,L: Fee: donor (plus finishFee) / Reserve: Escrow deletion frees 1 object on sponsor
  alt Deadline passes without release
    S->>L: EscrowCancel (unit returns to the sponsor)
    Note over S,L: Fee: sponsor / Reserve: Escrow deletion frees 1 object on sponsor
  end
```

Code: `src/match/match.ts` (`countMatchReleases`), `routes/api/match.ts`, `src/campaign/ui/MatchPanel.tsx`, `src/xrpl/escrow.ts`, `src/xrpl/batch.ts`.

- When the box account has `DepositAuth` on, the ledger refuses the donor's `EscrowFinish` (`tecNO_PERMISSION`, xrpl.org Deposit Authorization). So before handing out unit conditions, `/api/match` reads the box's `account_info` and refuses with 409 `deposit_auth` while `lsfDepositAuth` is set; if it cannot read it, 503.
- "Released so far" on the screen counts the box's `account_tx` entries that are validated, successful, `EscrowFinish`es with Memo `match` that deleted an Escrow to the box (`countMatchReleases`). D1's `match_escrow` and `match_release` are only locks that keep a unit or a gift from being handed out twice.

Whether the answer is handed out (`organizer_gift`, `mixed_donors` and so on) is decided in the diagram in [architecture.md](../architecture.md#matching-donations).

## Paper voucher

```mermaid
sequenceDiagram
  actor S as Sender
  actor P as Person handing over the voucher
  actor M as Merchant
  participant L as XRPL ledger
  S->>L: EscrowCreate (Destination merchant, Condition, CancelAfter 7, 30, or 90 days, no Memo)
  Note over S,L: Fee: sender / Reserve: 1 Escrow object held on sender (freed on Finish or Cancel)
  S-->>P: Hand over the paper voucher (answer, name, sender, merchant)
  P-->>M: Present the voucher at the shop
  M->>M: Read the voucher and check that Destination is the shop's own account
  M->>L: EscrowFinish (answer, no Memo)
  L-->>M: XRP arrives at the merchant
  Note over M,L: Fee: merchant (plus finishFee) / Reserve: Escrow deletion frees 1 object on sender
  alt Deadline passes unused
    S->>L: EscrowCancel (returns to the sender)
    Note over S,L: Fee: sender / Reserve: Escrow deletion frees 1 object on sender
  end
```

Code: `src/proxy/voucher.ts` (`voucherCreateTx`), `src/proxy/ui/ProxyVoucherCards.tsx`, `src/xrpl/escrow.ts`, `pages/proxy.tsx`.

The paper voucher carries its fulfillment in plain text. Anyone who sees it can send `EscrowFinish` first, but the destination is fixed to the shop, so the money only reaches the shop. When the voucher's escrow is already gone, the shop screen searches the shop's `account_tx` for the `EscrowFinish` that took it, and if found shows "This voucher was already paid to this shop. Hand over the goods." Otherwise it shows that the voucher was already used or taken back.

## Edge cases

- Nothing passes `finishAfter` to `escrowCreateTx` today. It stays for two-stage relief (ROADMAP mid-term #5, where `FinishAfter` holds back the later stage). `finishDate` is used to show escrows others created (`src/ui/IncomingEscrows.tsx`).
- When an RLUSD finish creates a trust line and when it does not is in the RLUSD item of [Common rules](#common-rules); the check before proxy claims is in [Disaster relief: receiving a payout](#disaster-relief-receiving-a-payout), `DepositAuth` boxes in [Matching donations](#matching-donations), and the plain-text fulfillment in [Paper voucher](#paper-voucher).
