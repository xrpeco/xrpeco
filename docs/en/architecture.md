# Architecture

> English translation of [architecture.md](../architecture.md). The Japanese file is the source; where they differ, it wins.

What to output is in [requirements.md](requirements.md), what each user needs is in [product.md](product.md), how technology is chosen is in [tech.md](tech.md), threats are in [security.md](security.md), and operations are in [maintenance.md](maintenance.md). This page only covers roles, data flow, and the intent behind what is stored.

## Roles

| Who                              | Holds                                                                                                                                                                                                                                                                                                                                    | Does not hold                      |
| -------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------- |
| **XRP Ledger**                   | Money, balances, transactions, Escrow, TokenEscrow, Ticket, Payment Channel, MPT, XLS-70 Credential, XLS-46 DynamicNFT, delegation, `Domain`                                                                                                                                                                                             | —                                  |
| **User device (browser native)** | Keys (derived each time from the biometric passkey's PRF, or stored encrypted with PRF), offline outbox (`localStorage` + Web Locks), contacts, fate read cache (IndexedDB, one key per user, 7 days, deleted on logout), Service Worker cache (Cache API + Background Sync), persistent storage protection (StorageManager `persist()`) | Plaintext private keys             |
| **Cloudflare D1 (SQLite)**       | Donation boxes, ledger index (`ledger_flow` / `rlusd_flow` / `campaign_ledger`), signed anpi and board posts, disaster alerts, Web Push subscriptions, Better Auth accounts and passkeys                                                                                                                                                 | User private keys or funds         |
| **Cloudflare KV**                | Normalized name lookup for proxy anpi, uptime monitoring history (24h), IPFS CID dedup cache (`ipfs:sha256:*`), monthly TURN relay usage (`src/call/turnUsageStore.ts`)                                                                                                                                                                  | Persistent primary data            |
| **Cloudflare R2**                | Donation box cover images, board photos (SHA-256 content-addressed `photos/<hash>`)                                                                                                                                                                                                                                                      | Personal information               |
| **Cloudflare Durable Objects**   | Live updates (disaster alerts, box totals and releases; `VOID_LIVE`), MPP payment-channel running totals (`PAYMENT_CHANNEL_SESSION`, unit-tested, not yet wired to a route), WebRTC P2P call signaling and presence (`defineRoom` in `void/ws`, `routes/call/[room].ws.ts`; Void creates the Durable Object)                             | Video and audio media (direct P2P) |
| **IPFS (Pinata)**                | Immutable pinning of hanko stamp DynamicNFT metadata and public evidence. Used only when `PINATA_JWT` is set; KV skips duplicates to stay within the free tier. If not set, stored in R2 and the origin                                                                                                                                  | Private data or keys               |
| **External public sources**      | Earthquakes (P2P Earthquake Information), JMA warnings, earthquakes, tsunamis and volcanoes; FDMA damage reports; GSI (Geospatial Information Authority of Japan) shelters and reverse geocoding; ECB exchange rates (Frankfurter); bitbank XRP/JPY closing prices (yen CSV)                                                             | —                                  |

When the ledger and the server disagree, the ledger is correct. Even if the server is down, a device that has opened and saved the tool pages can pay and receive with only the device and the ledger. Safety check-ins (anpi) can still be signed and handed over as QR codes, but delivering and showing them needs the server.

### Free by principle

- **Every feature used from the screen is free (0 JPY platform fee; XRPL network fees still apply).** Donations, creating donation boxes, anpi check-in, the board, shelter map, hanko, disaster relief claims, AI guide, transparency data feed (`/api/agent-feed` / `/mcp`), and voice and video calls are never charged.
- **Calls (`/call`)**: The basis is direct P2P through Durable Object signaling and public STUN. Cloudflare Realtime TURN relay, which crosses strict NATs, runs within the free tier (1,000 GB per month; beyond that, 0.05 USD per GB). Connection info is passed for both audio and video. The screen shows no paid notices, only "We may limit calls when many people are using them." `/api/call/ice` accepts optional `x402` support (testnet) from API users who add `paid=1` to a video request, but the screen never sends it.
- **Call bandwidth**: Outgoing video is capped at 250 kbps (`src/call/bitrate.ts`). Without a cap, Chromium sends up to 1.7 Mbps at 640×480. The cap reduces both the user's bandwidth and the relay's bandwidth to about one fifth (a one-hour one-to-one video call goes from about 1.65 GB to about 0.3 GB; calculated from libwebrtc defaults, not measured on devices). On poor connections, browser congestion control lowers it further. Relay connection info is valid for 3 hours. Cloudflare cuts expired relays, so this lasts longer than a call. There is also a monthly cap on relay bandwidth. If `CF_ANALYTICS_API_TOKEN` is set, a cron reads this month's TURN usage from Cloudflare analytics every hour. When usage reaches 800 GB (just under the 1,000 GB free tier), `/api/call/ice` stops returning relay connection info and offers only P2P and STUN (`src/call/turnUsage.ts`). The screen notice "We may limit calls when many people are using them" refers to this behavior.

## Keys and signing

- There are two wallet types. `passkey` derives the key from PRF each time. `sealed` stores an imported key or key from words on the device, encrypted with PRF. Neither stores a plaintext key.
- Each signature requires one user-confirmed passkey operation. The key lives only for that signature. When the passkey is on this device no network is used, so signing works offline. A passkey on another phone reached by QR code needs internet on both devices.
- Creating a wallet asks the browser to keep its storage (`navigator.storage.persist()`). Safari may erase a site's storage after 7 days without use in a tab, and the `sealed` ciphertext exists only on the device.
- The passkey rpID is the host that is open. A different host means a different wallet.
- Organizer login (a Better Auth passkey; only seeded local accounts have passwords) is a separate credential from the wallet. An organizer proves "I hold the key for this address" by signing a challenge issued by the server (`requireWalletProof`). Used challenges are recorded in `used_challenge` and cannot be reused within their 5-minute validity.
- On mainnet, before signing, one confirmation dialog shows the destination and the amount (XRP, MPT, or issued currency). `confirmSend` is received by `src/ui/ConfirmHost.tsx` in the layout; Esc and the background cancel. A caller that shows its own confirmation screen (delegation) passes `send(tx, { confirmed: true })` so the user is not asked twice. Testnet does not ask.

## Reading the ledger

### Index and browser comparison

For each donation box, the server copies the XRP inflows and outflows confirmed on the ledger into D1. Totals on list cards and on the first HTML of a donation box come from this index. The browser reads the latest ledger page itself and compares.

| Table             | Key                                                                                | Contents                                                                                                                                                                                                   |
| ----------------- | ---------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `ledger_flow`     | `<campaignId>:<hash>` (later flows add `:<n>`; one transaction can span two boxes) | Direction, counterparty, drops, confirmed time (ms; null if missing, so it is not counted as a donation), ledger, memo text                                                                                |
| `campaign_ledger` | Donation box id                                                                    | `indexedLedger` (everything up to here is copied; 0 means unread), balance, received and paid totals, count, donor count, average, median, last donation, `lastTx` (previous `PreviousTxnID`), `checkedAt` |

- Received amounts count only deposits after the box was opened (same rule as `giftsSince`). All paid amounts are counted.
- Drops are stored as integers. Exact up to 2^53 drops (9 billion XRP).
- The transaction list index is a single `ledger_flow (campaignId, ledger, id)` index.

Update (`crons/ledger.ts`, every 2 minutes; processing is in `src/index/indexer.ts`, and the pure function shared with the browser is `src/index/flows.ts`):

1. Sort donation boxes by oldest `checkedAt` first (unread come first), and keep only those that `readDue` selects. A box that changed in the last hour, was never read, or is not caught up is read every run; any other box is read once every 10 minutes. Right after an in-app send, `POST /api/ledger-touch` sets `changedAt`, so the next run reads that box. One run makes up to 40 ledger requests, 4 boxes at a time.
2. For each box, one `account_info` (validated). If `PreviousTxnID` matches the previous one, advance `indexedLedger` and write only the balance. While all boxes can be read in one pass (40 boxes or fewer), this write happens at most once every 10 minutes per box (`idleSaveDue`). Beyond that, it is written each time to rotate the order.
3. If it changed, read `account_tx` with `forward: true` and `ledger_index_min = indexedLedger + 1`, 200 at a time, and add rows with `ON CONFLICT DO NOTHING`. After reading the last page, `indexedLedger = ledger_index_max`. If the budget runs out, advance to the last transaction's ledger minus 1, and the next run rereads from that ledger. `lgrIdxsInvalid` means "nothing newer."
4. Recalculate the box's totals only when rows were added.

What one run reads and writes for each box.

```mermaid
flowchart TD
  T["crons/ledger.ts (every 2 minutes)"] --> Q["Sort boxes by checkedAt, oldest first (never read first)"]
  Q --> D{"readDue: never read, not caught up, moved in the last hour, or 10 minutes since the last check"}
  D -->|no| W["Not read this run"]
  D -->|yes| I["Read account_info (validated) once. At most 40 ledger requests per run"]
  I --> M{"The account exists on the ledger"}
  M -->|no| X["Write balance 0. A box read before also loses its flows and totals (network reset)"]
  M -->|yes| C{"Stored indexedLedger is more than 100,000 past the validated ledger"}
  C -->|yes| RS["Delete the box's flows and read again from 0 (testnet reset)"]
  C -->|no| P{"PreviousTxnID (lastTx) is the same as last time"}
  RS --> A
  P -->|yes| ID{"idleSaveDue: once per 10 minutes (every run when there are over 40 boxes)"}
  ID -->|yes| S1["Write only the balance and indexedLedger"]
  ID -->|no| S0["Write nothing"]
  P -->|no| A["Read account_tx forward from indexedLedger + 1, 200 at a time, adding rows with ON CONFLICT DO NOTHING"]
  A --> E{"Reached the last page"}
  E -->|yes| F["Save indexedLedger = ledger_index_max and lastTx"]
  E -->|"budget used up"| G["Advance to the last transaction's ledger − 1 and do not save lastTx (the next run continues)"]
  F --> H["Only if rows were added: recompute the totals and notify live"]
  G --> H
```

Browser comparison (`readLedgerHead`): two requests, `account_info` and the latest page of `account_tx` (200 items). Transactions newer than `indexedLedger` are shown as "N entries ahead of the index." Within the range both have, hash, direction, and drops are compared. A match shows "matches the ledger." A mismatch shows a warning and prompts the user to check the explorer. If a box has no rows in the index yet, the browser reads them itself. It reads up to 10 pages (`MAX_PAGES`, 2000 items), newest first. If older transactions exist, it shows "partial" (caller: `src/campaign/useBook.ts`; limit: `MAX_PAGES` in `src/xrpl/ledger.ts`).

Other history reads also either read to the end or say they are partial.

- Matching's "Released so far" (`src/campaign/ui/MatchPanel.tsx`) counts up to 2000 entries of the box history. If older transactions exist, it shows "at least N".
- The stamp book totals (`pages/hanko.tsx`, `readHankoHistory`) count up to 2000 entries. If older transactions exist, the page says the totals cover the newest 2000 only. Totals pinned to an NFT (`readHankoTx(..., true)`) refuse a history that is too long.
- The paper voucher "already paid" check (`src/proxy/ui/ProxyVoucherCards.tsx`) reads the history of the person who made the voucher (`code.o`), 200 entries at a time, up to 10 pages, until it finds the payment or the history ends. EscrowFinish also changes the maker's account, so it appears in that history. If the read stops early, the page does not say "already used". It says the payment could not be checked.

The spendable balance (`spendable`, `src/xrpl/account.ts`) subtracts the FeeSettings reserves (base and per object) that `readAccount` reads together with `account_info`. Reserves change only through a validator SetFee vote ([xrpl.org: Reserves](https://xrpl.org/docs/concepts/accounts/reserves)), so each client reads them once. `BASE_RESERVE_DROPS` and `OWNER_RESERVE_DROPS` are used only for figures in UI text. If they differ from the ledger, `/api/health` reports `reserve_changed`.

The transaction list is a nested list of 100 items each, and "Show older transactions" loads more. The paper crane count and total use the count of all items. The donor wall, destinations, money flow, and CSV are built from rows already loaded. The trend graph appears only when all rows are loaded.

There are two CSVs (`src/ui/Ledger.tsx`). The ledger CSV keeps each amount in its own currency and converts nothing (`flowsCsv`). The yen CSV (`src/campaign/jpyCsv.ts`) dates each row in Japan time and converts it to yen.

The yen CSV holds only XRP and RLUSD payments and finished XRP escrows. It leaves out fees, the payment that opened the account, RLUSD escrows, XRP escrows not yet finished, reserves, trust lines, other tokens and NFTs. The page says so beside the button.

- **Bank statement CSV**: the bank-account layout of freee会計's statement upload (明細アップロード): transaction date, outgoing and incoming amounts in whole yen, and a description. Columns to the right keep the currency, quantity, rate, rate date, source and transaction hash. freee asks which column is which on upload, so the extra columns can be left unassigned. MoneyForward クラウド会計's statement import also lets the user pick the date, description and amount columns on upload, so the same file can be read there. This is untried with a real account, and that import defaults to Shift-JIS while this file is UTF-8 with a BOM. Both services refuse 0-yen rows, so rows under 1 yen are left out.

Yen rates: for XRP, following question 1-4 of the National Tax Agency FAQ on crypto assets (暗号資産等に関する税務上の取扱いについて), the previous day's last trade price published by a price publisher (bitbank). The FAQ's principle is the market price at receipt; the previous day's price is accepted when the market did not swing much. bitbank's hourly candle that starts at 14:00Z closes at midnight Japan time, so its close is the previous day's closing price (the browser reads `public.bitbank.cc`, which the CSP's `connect-src` lists). RLUSD has no yen market in Japan, so it is valued as US dollars at the day's ECB USD/JPY reference rate (`/api/fx`). If any day's rate cannot be read, no file is saved. A row without a close time cannot be dated or priced, so it is left out.

Limits: a receipt for the donation deduction (寄附金控除) must name the donor and their address (same FAQ, 1-4). xrpeco holds neither, so the yen CSV is material for books and tax returns, not receipts.

The yen CSV is also built only from rows already loaded, and the page says so beside the button. On testnet, XRP is still valued at bitbank's mainnet price, but testnet XRP has no value: the page marks the amounts as reference only, the file name ends in `-testnet`, and each row's description starts with `[テストネット参考値]`. RLUSD rates take one `/api/fx` request per day, and that API allows 60 a minute (`RATE_WRITE`), so for a box whose RLUSD transactions span more than 60 days some rates are not read and no file is saved.

### Which node is read

| Reader                                           | testnet                                                                                                      | mainnet                                       |
| ------------------------------------------------ | ------------------------------------------------------------------------------------------------------------ | --------------------------------------------- |
| Browser (WebSocket, failover in order)           | Clio `wss://clio.altnet.rippletest.net:51233` → `wss://s.altnet.rippletest.net:51233` (not the default node) | default node → `wss://s2.ripple.com`          |
| Server history reads (index, `tx`, `account_tx`) | Clio `https://clio.altnet.rippletest.net:51234/` → default node → `https://s.altnet.rippletest.net:51234/`   | `https://s2.ripple.com:51234/` → default node |
| Server other (move to backup after 6 seconds)    | default node → `https://s.altnet.rippletest.net:51234/`                                                      | default node → `https://s2.ripple.com:51234/` |

The default JSON-RPC node on testnet and s.altnet keep only recent ledgers (how long depends on each node's settings), so old donations disappear from donation boxes. Only Clio holds full history. Clio's JSON-RPC does not return CORS headers, so the browser reads over WebSocket. Failover skips only nodes that do not respond and faults such as `tooBusy` and `noCurrent`. Ledger answers such as `actNotFound` are returned as is. The CSP `connect-src` is generated from the list of nodes the browser uses.

## Donation boxes

| Table             | Intent                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| ----------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `campaign`        | Donation box. `account` is unique and does not change after creation. `kind` is `RELIEF` or `SONAE` (`SONAE` requires a prefecture). Title 1–60 characters, description up to 1000 characters, who it helps (`beneficiary`) up to 300 characters. Target amount, deadline (within 3 years), location (latitude and longitude rounded to 3 decimal places, about 100 m, when saved), cover photo (R2 hash), SONAE `condition` / `fulfillment` / `releasedAt` / `triggerNote` (triggers allow them only on `SONAE`, which must have `condition` and `fulfillment`). Does not store voucher issuance IDs; they are read from the ledger |
| `campaign_update` | Spending report. Body text, the transaction hashes of the withdrawals it explains (up to 10), photo, and the box key's signature (`proof`: challenge, public key, signature, origin, app). When it was pinned to IPFS, its CID (`cid`)                                                                                                                                                                                                                                                                                                                                                                                               |
| `campaign_payee`  | Name the organizer gave to a payee address. Unique per box and address pair. Not part of the signed report contents, and it can change later                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |

- Creating a box, saving payee names, posting spending reports, and triggering a demo release all require a signature from the donation box account's key, in addition to login. Closing a box (`campaign.close`) requires only the logged-in organizer.
- A spending report's signature is over the action name plus a SHA-256 of the contents, `campaign.postUpdate <box id> <SHA-256 of text, photo hash and payout hashes>` (`reportProofName`, `src/campaign/proofName.ts`), so it covers the report, not only the box id. The server refuses a report whose contents do not match the signature, keeps the signature in D1 (`proof`), and pins the contents together with the signature to IPFS. When the pin fails (no key, quota spent, Pinata down), the periodic cron (`crons/_reports.ts`, at minute 30 of each hour, up to 5 reports) pins the report again from the signature in D1.
- For each report, the box page checks the signature from D1 in the browser with `verifySpendingReport` and shows "Signature checked against the box account" or "Signature does not match the box account". A report posted before signatures were kept shows "No signature kept for this report". Anyone can check the IPFS copy the same way.
- A report can cite payouts in XRP and in RLUSD that left the box. Each shows its amount in its own currency, and the two are never added. The report form lists the payouts no report cites yet first, up to 20. One report cites at most 10, so each report moves the next uncited payouts into the list.
- Payee names are the organizer's labels, not part of the signed report. The box page says so and points out that the ledger records the address.
- The list can be filtered by prefecture and account. Unknown arguments are discarded so the query cannot be widened.
- Donations are `Payment`. The message is `message` in Memo `gift` (`xrp.eco/gift/v1`), up to 80 characters (`MESSAGE_MAX`). `xrp.eco/msg` memos are also read. Ledger strings are displayed only as text.
- Receipt `/tx/<hash>` reads one transaction from the ledger and shows the donation boxes and payees it touches. Its heading depends on the kind. Only a validated, successful payment into a box is a "Donation receipt". A payment out of a box is a "Payout record", and anything else (failed, not validated, no box involved) is a "Transaction record".
- Batch donations use `Batch` (up to 8 items, `ALL_OR_NOTHING`). The outer `tesSUCCESS` means only "processed," so each inner item is checked one by one.
- Delegation for paying the organizer's staff is in the Delegation section.

### Paper cranes and kigan

- 1 crane = one deposit of at least 1 XRP (`CRANE_MIN_DROPS`) confirmed on the ledger after the box was opened. Order is by ledger, and within the same ledger by hash (the index does not keep order within a ledger, so everyone sees the same order). Size does not change by amount.
- kigan (満願) record: when 1000 cranes are reached, the donation box account creates a Credential `ECO_KIGAN` addressed to itself (`CredentialCreate`. The ledger does not accept a `Payment` to oneself, but this is accepted and the reserve does not affect others). `URI` is `xrp.eco/kigan/v1/<SHA-256 (uppercase hex) of the first 1000 hashes joined by newlines>/<the 1000th hash>`, fitting within the ledger's 256-byte limit. No money moves, so it is not in the index. An `AccountSet` record with `MemoType` `xrp.eco/kigan` is also read.
- Verification: the transaction is confirmed with `tesSUCCESS`, the sender is the donation box account, and `URI` (or `lastGift` and `cranes` in the `AccountSet` memo) matches a value recalculated from the first 1000 cranes before the record. Only the first valid record on the ledger is counted. The browser reads up to 20 pages (4000 items) from the ledger, oldest first, to find the record. For boxes beyond that, it reads the live `ECO_KIGAN` (the named donation must remain on the pages read).
- Senbazuru (千羽鶴) proof: senbazuru goes to the beneficiary (the box account). When the server reads the ledger again and confirms that one payment cited by a spending report (`campaign_update`) is a confirmed outflow from this box (`out` in `ledger_flow` / `rlusd_flow`), `POST /api/senbazuru` signs `ECO_SENBAZURU` `CredentialCreate` with xrpeco's verification account (`XRPL_VERIFIER_SEED`, a key apart from the faucet's). Subject is the box account. `URI` is `xrp.eco/senbazuru/v1/<box id>/<payment hash>/<number of donors>` (the number is the count of accounts that donated after the box was opened. URIs with only the box id, or only the id and hash, are also read). The box accepts with its own passkey via `CredentialAccept` (one reserve is held by the box account and returned on deletion). A box's claim alone does not trigger issuance.
- Link to hanko: in the donor's hanko, the seal for that box shows "reported" if the box accepts senbazuru from the verification account. It links to `/tx/<payment hash>`. The NFT URI and attributes of a hanko include the count of reported boxes (`r`), and it can be updated as the count rises. The donation box page shows senbazuru, the donor count, and a link to the payment.
- Image saving is drawn on a browser canvas. The server is not used.

### Hanko (seal book)

From the address's `account_tx`, one seal is made for each donation box the user gave to, in the order first donated. Each seal lists up to 12 cranes the user folded in that box, oldest first, each linked to its receipt. Donations to SONAE are `EscrowCreate`, not `Payment`, so they are counted from the donor, amount, and box shown by the Escrow.

The screen is an accordion-style book: a cover (short address, totals of boxes, cranes, and XRP), then one page per box. On phones it swipes horizontally (CSS scroll-snap); on wide screens it shows two pages side by side. The seal stamp is decided by `sealOf` in `src/hanko/seal.ts`, a pure function of the box id (outline, frame, pattern, tilt; the character is the first kanji of the title or 回). The same box has the same seal in every book. Pages are SVG; "Save image" converts the SVG to PNG on a canvas.

xrpeco never issues hanko NFTs automatically (the only NFTs it issues on its own are the `/relief` grant receipts: [tx/escrow.md](tx/escrow.md#disaster-relief-grant-receipts-dynamicnft)). Each one costs a fee and the holder's reserve (0.2 XRP per NFTokenPage). Seals are built from the donation transactions themselves and anyone can build the same result, so the level of verifiability is the same as the NFT. If the owner wishes, they can issue a per-box stamp as a DynamicNFT (XLS-46) from their own wallet at `/hanko` and update it later. The server counts its content from the ledger and pins it to IPFS, so the `URI` is `ipfs://<CID>` ([tx/tokens.md](tx/tokens.md#hanko-stamps-on-ipfs), `src/xrpl/hankoNft.ts`, `routes/api/hanko-nft.ts`).

## SONAE and release on earthquake

1. At creation, the server makes a 32-byte answer and stores a PREIMAGE-SHA-256 `condition` (`A0258020` + SHA-256 + `810120`) and `fulfillment` (`A0228020` + the answer). `fulfillment` is not returned by the API until release.
2. Donors deposit with `EscrowCreate` (destination is the donation box, `CancelAfter` one year later). The server does not touch money.
3. `crons/_quake.ts` (every 10 minutes, called from `crons/periodic.ts`) looks up unreleased `SONAE` boxes that the organizer has not closed, reads the P2P Earthquake Information `code: 551` history (100 entries), and passes it, per box, to `matchQuake` (`src/disaster/quake.ts`). It writes `releasedAt` and `triggerNote` for the first earthquake that meets all four conditions. (a) It is not a seismic intensity flash report (`issue.type` is `ScalePrompt`): that report is by region, and a release cannot be undone, so the detailed report with per-point intensities is awaited. (b) `code` is 551. (c) The earthquake's time is after the box's `createdAt`; an earthquake before the box opened releases nothing. (d) The highest intensity among the box's prefecture's points is at least `RELEASE_SCALE` (55, intensity 6-lower). If the fetch fails or the JSON cannot be read, it does nothing. After the D1 write, the verifier account issues an `ECO_KAIHO` credential to the box. Boxes it could not send to are retried by the same cron from its next run, up to 8 boxes a run (`backfillReleases`, [tx/credentials.md](tx/credentials.md#pledge-release-eco_kaiho)). The release screens read the ledger's `ECO_KAIHO`.
4. After release, the organizer sends `EscrowFinish` in a `Batch` (`INDEPENDENT`, 8 at a time). If someone already canceled an Escrow, the rest do not stop. For each Batch, the page shows "released (with receipt link)" or "not released (engine result)" per donor and amount, plus totals (`src/xrpl/batchSummary.ts`). Unreleased amounts stay in the holdings list, and pressing again retries.
5. If not released after one year, the donor takes it back with `EscrowCancel`. This is not automatic.
6. On networks where the issuer allows it, deposits can also be made in RLUSD. RLUSD `EscrowCreate` (XLS-85) succeeds only while the issuer account has `lsfAllowTrustLineLocking` (`0x40000000`) set. So the app reads the issuer's `Flags` from `account_info` at runtime rather than checking the network name (`lockAllowed`). The screen reads `readEscrowFacts` once, and `escrowBlocker` shows one line explaining the reason in this order: no issuer, deposits not allowed, the box's trust line is deep frozen, donor balance too low. The box needs no RLUSD trust line when the donor deposits. The RLUSD issuer does not require authorization (`RequireAuth`), so when the box itself sends `EscrowFinish`, the ledger creates the missing trust line (xrpl.org, Escrow concept). That line's 0.2 XRP reserve is then held by the box account; if the box lacks the reserve, `EscrowFinish` fails with `tecNO_LINE_INSUF_RESERVE`. The SONAE screen does not tell the owner to add a trust line first. XRP and RLUSD totals are not added together; they appear on separate lines (`escrowMicro` treats "RLUSD" from a different issuer as 0).
7. On testnet only, the organizer can use "release as a demo" (`triggerNote = 'デモ'`). On mainnet, the server refuses.

The release decision (`matchQuake` and its caller):

```mermaid
flowchart TD
  T["crons/_quake.ts (every 10 minutes)"] --> W{"There are unreleased, unclosed SONAE boxes"}
  W -->|no| E1["Do nothing"]
  W -->|yes| F["Fetch the latest 100 entries of P2P Earthquake Information code 551"]
  F --> OK{"Fetched and the shape is readable"}
  OK -->|no| E2["Do nothing (wait for the next run)"]
  OK -->|yes| B["For each box, call matchQuake with the history, the box's prefecture and its createdAt"]
  B --> S{"Seismic intensity flash report (ScalePrompt)"}
  S -->|yes| NEXT["Next earthquake (wait for the detailed report)"]
  S -->|no| C{"code is 551 and the earthquake time is after the box's createdAt"}
  C -->|no| NEXT
  C -->|yes| M{"Highest intensity among the box's prefecture's points is 55 (6-lower) or more"}
  M -->|no| NEXT
  M -->|yes| R["releaseCampaign: write releasedAt and triggerNote to D1, show the answer on the box page, notify live. Then the verifier issues ECO_KAIHO to the box"]
  NEXT --> N{"More earthquakes remain"}
  N -->|yes| S
  N -->|no| E3["This box is not released"]
```

Remaining trust: if the server reveals the answer early, the organizer receives early.

### Return bonus

For a `SONAE` box past its release deadline with deposits settled, sponsors issue one `Check` each to donors who deposited early (`src/campaign/bonus.ts`, Memo `bonus`). Eligibility is deposits made before the deadline; the top N donors are ranked by ledger order, and within the same ledger by hash. The sponsor does not hold donors' money, and a `Check` is only a promise. The donor cashes it with their passkey. If the sponsor's balance is insufficient, the ledger refuses. Any amount not cashed is canceled by the sponsor after the deadline. No automatic processing exists. The screen `BonusPanel` shows nothing before the deadline.

## Matching donations

In `RELIEF` boxes, sponsors deposit many one-slot conditional `Escrow` entries with the box as the destination (`src/match/match.ts`, Memo `match`). Slots are identified by a random `slot`, and the same condition is never used twice (using it twice would expose the second key when the first is released). The server does not hold the account key. It holds only the secret used to derive each slot's release answer (`MATCH_SECRET`; a short value counts as not set), and it hands out one per donation confirmed on the ledger (only XRP donations where `delivered_amount` is XRP). It writes `match_escrow` and `match_release` in one batch before returning the answer, so the same donation or slot cannot be used twice. The donor sends `EscrowFinish` themselves and includes the hashes of the donations it draws on (up to 12) in the Memo. The destination is fixed to the box at creation, so even if the secret leaks, funds can only be released early to the box, not elsewhere. Slots not released return to the sponsor after `CancelAfter`. RLUSD donations do not open slots. When the box account has `DepositAuth` on, `GET /api/match`, which hands out slot conditions, refuses with 409 `deposit_auth` (the ledger would refuse the donors' `EscrowFinish`). "Released so far" on screen is counted not from D1 but from the Memo `match` `EscrowFinish`es in the box's `account_tx` (`countMatchReleases`).

Whether `POST /api/match` hands out the answer (fulfillment). The ledger is read from a node with long history.

```mermaid
flowchart TD
  A["Donor: POST /api/match (campaign, 1 to 12 gift hashes, owner, sequence)"] --> S{"MATCH_SECRET is at least 32 characters"}
  S -->|no| N["503 not_configured"]
  S -->|yes| E{"The ledger Escrow's destination is this box and its creator is owner"}
  E -->|no| X1["422 not_a_match_escrow"]
  E -->|yes| T{"Less than 2 minutes to CancelAfter"}
  T -->|yes| X2["422 expired (no gift is spent)"]
  T -->|no| M{"The creation Memo match has this campaign and the unit, and the condition derived from the secret equals the Escrow's Condition"}
  M -->|no| X1
  M -->|yes| G["Read each gift hash with tx"]
  G --> V{"A validated XRP Payment with tesSUCCESS, destination the box"}
  V -->|no| X3["422 not_validated, not_xrp_payment, wrong_box"]
  V -->|yes| O{"The donor is the box, one of the organizer's other boxes, or a named payee"}
  O -->|yes| X4["422 organizer_gift"]
  O -->|no| B{"Every gift is after the slot's Escrow was created"}
  B -->|no| X5["422 before_escrow"]
  B -->|yes| D{"Only one donor"}
  D -->|no| X6["422 mixed_donors"]
  D -->|yes| Z{"The delivered_amount total is at least one unit"}
  Z -->|no| X7["422 too_small"]
  Z -->|yes| R["If an answer was handed out over 10 minutes ago and the Escrow is still on the ledger, free that slot (freeStaleClaim)"]
  R --> W["Write match_escrow and match_release in one batch"]
  W -->|"gift or slot already used"| X8["409 already_matched (asking again for the same slot and gifts gets the same answer)"]
  W -->|written| OK["Return the fulfillment. The donor sends EscrowFinish (Memo match with up to 12 gift hashes, within 1 KB)"]
```

## RLUSD donations

A box can receive RLUSD only when its own account has a trust line to the issuer for RLUSD (the owner-only button on `/c/<id>` sends `TrustSet`. Limit 100,000; reserve one line). The donor also needs a trust line and balance. The donation is a `Payment` (Memo `gift`, `InvoiceID` per send) without `tfPartialPayment`. The index writes RLUSD from the same `account_tx` pages into `rlusd_flow` (`ledger_flow` keeps XRP drops and is unchanged). `campaign_ledger.rlusdGifts` and `rlusdMicro` are the totals; `Campaign.rlusdFlows` is the list. The browser comparison and boxes without an index read from the latest page through `toRlusdFlows`. RLUSD is not converted to XRP and is not counted toward target amounts, paper cranes, or hanko counts. `Batch` on `/give`, fee sharing, and reminder amounts and matching are XRP only.

## Monthly reminder

On `/give`, the user picks a day (1–28), and the box and amount in the current cart are saved to `push_subscription`. A device that turns on only the reminder does not get emergency alerts (`alerts` is false). `crons/_reminder.ts` runs daily at 00:00 UTC (09:00 in Japan) and queues that day's items in the `queues/news-push.ts` Queue. The consumer sends Web Push to matching people, 25 at a time. The notification opens `/give?to=<box>&amount=<amount>`. The server sends no money; the signature is the user's own. Without `VAPID_*`, no reminders are sent.

## Offline payments

| Asset         | Limit per payment | Constant (`src/xrpl/offline.ts`) |
| ------------- | ----------------- | -------------------------------- |
| XRP           | 20 XRP            | `OFFLINE_MAX_DROPS`              |
| RLUSD         | 100 RLUSD         | `OFFLINE_MAX_RLUSD_MICRO`        |
| MPT (voucher) | 100,000 units     | `OFFLINE_MAX_MPT`                |

1. While there is signal, `TicketCreate` reserves 5 Tickets (1 XRP is locked as reserve).
2. Offline, use a Ticket to sign a `Payment` without `LastLedgerSequence` (fee 100 drops, or 1,000 drops when the payer picks the congestion fee before signing; up to the limits in the table above), and pass the blob by QR. The device records the Ticket sequence used (per account) and the spendable balance. When signal returns, the ledger's Ticket list is read again, and used sequences that are gone from the list (consumed on the ledger) are removed from the record. Sequences larger than any in the list are kept, since a lagging node may not yet see the `TicketCreate`.
3. The recipient checks the blob offline: it can be read → signature and signer → `Payment` → destination is self → asset (XRP, or RLUSD trust line / authorized MPT that the recipient recorded while online; zero amounts, partial payments, paths, and `SendMax` are refused) → within limit (table above) → Ticket present → not already held. If it passes, it goes into the holdings box as "unconfirmed." If the recipient's account is not yet on the ledger (`missing`), `/receive` and `/pay` show a warning that the first XRP of at least 1 XRP is needed.
4. Whichever side has signal first sends to the ledger. The result is recorded as `settled` / `bounced` / `sent` (timeout). A `tel` that the node refuses for now stays `queued` and is retried. The same blob is included at most once no matter how many times it is sent. Spendable balance also subtracts the user's own payments that became `settled` after the record was made.
5. Paying two people with the same Ticket: whichever reaches the ledger later fails. This cannot be prevented, so limits and the "unconfirmed" display reduce the damage. For offline payments over the limit to a fixed recipient, a **Payment Channel** (`src/xrpl/paychan.ts`), where double payment cannot occur as long as the shop redeems before the channel closes, is used. The payer creates a channel on signal with `PaymentChannelCreate` (`SettleDelay` 3 or 7 days, `CancelAfter` 30 days), signed by the account passkey wallet with `PublicKey` set to a channel-only Ed25519 key derived from the account key through domain-separated signing. If the recipient records `account_objects` (`payment_channel`) while online, they can verify a cumulative claim QR (`eco:claim:…`) signed by that channel-only key offline and settle later with `PaymentChannelClaim` themselves (settlement by the recipient succeeds even with `DepositAuth` enabled; a submission by the payer or a third party fails with `tecNO_PERMISSION`). The channel ID formula (`SHA512Half(0x0078 || src || dst || uint32BE(seq))`) and the signature of the dedicated key were checked on testnet (`rippled 3.5.0-rc6`) against the real values from `account_channels` and `channel_verify`.

### Device holdings box and resending

- There are four holdings boxes: payments, anpi, proxy reports, and posts. The payments box also holds the record (0 drops rows, shown as "claim relay") for `EscrowFinish` claim requests that a proxy signed at `/proxy` and passed by QR. It is sent when signal returns. Clearing the device record does not stop an already-shared signed blob from being sent by someone. All are stored in the device's `localStorage`. One item is a few hundred bytes, so about 5 MB of site storage holds thousands. Posts with photos are not held; without signal they are refused on the spot (they are about 2 MB). A failed write (out of storage) shows "could not save" on screen and keeps what is already held (Ticket records and proxy-prepared claim records go through the same writes).
- Payment `settled` / `bounced` items older than 30 days are removed during resend (`queued` / `sent` are never removed; `settled` items after the record was made are kept because they reduce spendable balance).
- The header "waiting" count sums all four boxes.
- Each item is read separately. Only a malformed item (corrupted, version mismatch) is discarded; other records remain. The contents before discarding are saved once to `<key>:bad` (`readEntries` in `src/lib/outbox.ts`).
- Resend is triggered by page load, `online`, `visibilitychange` (picks up signal that returned while sleeping), a new item being added, and every 15 seconds while anything is waiting (on Wi-Fi without internet, `navigator.onLine` stays true and `online` never fires). Code that sends (ledger client, signature verification) loads only when something is waiting (`src/lib/useOutboxFlush.ts`). Sending happens one box at a time under a lock shared across tabs, and confirmed items are skipped. If the payer and the recipient send the same blob at the same time, the later one is refused with `tefNO_TICKET`. Until the other side's transaction is visible on the node, the item stays `sent` for up to 2 minutes; if found it becomes `settled`, and if not, `bounced`.
- For anpi, proxy reports, and posts, the server counts delivery as successful only when it returns 200 with `{ ok: true }` (captive portal login screens at shelters return 200 with HTML for any POST). 400 is a permanent refusal: the item is removed from the box and the latest 20 are kept under `<key>:refused`, and the anpi screen shows "refused by the server." If a report's time is in the future because the device clock is ahead, the server returns 425 and the device keeps it and resends (up to 2 days ahead; beyond that, 400). Any other answer and network failures are kept.
- If an anpi, proxy report, or photo-less post POST fails, the Service Worker also holds the same POST through Background Sync (`eco-reports`, kept for 7 days) and resends it even after all tabs are closed (Chromium. Other browsers do this the next time the worker wakes). All three APIs are idempotent, so receiving twice causes no harm.

What `flushOutbox` decides for each payment.

```mermaid
flowchart TD
  A["flushOutbox: each held blob in turn (inside the cross-tab lock)"] --> B{"Status"}
  B -->|"settled or bounced"| Z["Leave it (delete if older than 30 days)"]
  B -->|sent| C["Look up the same transaction with tx"]
  B -->|queued| D["Send the blob (submitAndWait)"]
  C -->|"validated with a result"| R["settled for tesSUCCESS, otherwise bounced"]
  C -->|"not validated yet"| S["Stay sent"]
  C -->|"the node says it has no such transaction"| D
  C -->|"no signal or a node fault"| K["Leave it, look up again next run"]
  D -->|"the ledger returned a result"| R
  D -->|"timeout or expired"| S
  D -->|"tel (the node refuses for now)"| K
  D -->|"cannot connect"| STOP["Stop here (the rest next run)"]
  D -->|"the ledger refused"| Q["Look up with tx once more"]
  Q -->|"found (the other side sent first)"| R
  Q -->|"cannot look up"| K
  Q -->|"not found"| T{"tefNO_TICKET or tefPAST_SEQ"}
  T -->|no| BO["bounced"]
  T -->|yes| W{"Within 2 minutes of becoming unseen"}
  W -->|yes| S
  W -->|no| BO
```

### Service Worker

- Tool pages (`/pay`, `/receive`, `/anpi`, `/wallet`, `/map`, `/board`, `/contacts`, `/proxy`, `/disaster`, `/news` in `src/lib/offlinePaths.ts`) and the home (`/`, `OFFLINE_HOME`) are fetched at install and stored in `tools-next`, and moved to `tools` at activate. If any one fails, install fails and the previous worker remains. While waiting, the previous worker keeps serving the version whose chunks still match. The home is fetched too because the first page loads before the worker takes over, so it is not saved on that visit.
- New versions do not swap in automatically (`registerType: 'prompt'`). Registration and version tracking use the browser's API (`src/lib/swUpdate.ts`; vite-plugin-pwa's registration is not used, because it reloads every open tab once the new worker takes control). When a worker is waiting, the toast "A new version is ready." appears (`src/ui/UpdatePrompt.tsx`). "Reload" sends `SKIP_WAITING` and reloads that tab alone once the new worker controls it. Other tabs are not reloaded and show the same toast, so a payment being filled in or a QR code on screen is not lost; their "Reload" reloads into the version already in charge. If dismissed, it appears again the next time the screen is returned to while the tab is still on the old version. A new version is checked for every hour, when the screen is returned to, on `online`, and when a chunk fails to load (`vite:preloadError`; a deploy removes the previous version's files from the server).
- Navigation uses Navigation Preload, fetching in parallel with the worker starting.
- Navigation to tool pages uses NetworkFirst, waiting 4 seconds and then returning the saved copy if no response (weak shelter signal often means "connected but no reply"). It also returns the saved copy when the server returns 5xx. Saving is one entry per page. `/pay?to=…` with a query opens the saved `/pay`. It is not precached because with cache-first the header (login state, language) would freeze at install time.
- Other pages use NetworkFirst with a 10-second wait (`pages`, 24 hours, 100 entries). If nothing is saved, it falls back to the precached `/offline.html`. The timeout works only when a saved copy exists, so a slow page with nothing saved just waits. The app opens from `/`, so an unresponsive connection does not leave the app frozen.
- When the disk is full, `pages` and `images` are deleted first (`purgeOnQuotaError`), so the precache and the tool pages stay.
- Our own `/assets/` (JS, CSS, and fonts that are not precached) use CacheFirst (`assets`, 30 days, 200 entries). Images go to a separate `images` cache (30 days, 200 entries); from other origins only images (map tiles) are stored. They are kept apart so map tiles never push the code out. A first visit loads its code before the worker takes over, so once the worker is in charge the page fetches the `/assets/` it loaded again to store them (`warmCodeCache` in `src/ui/UpdatePrompt.tsx`). When `assets` does not have a file, the other caches are searched too: a tool page opened online while a new version waits is saved as the new version's HTML, and the chunks it loads later (the QR scanner, the outbox senders) are only in the waiting worker's precache (hashed files are stored under their plain URL).
- Responses from APIs requiring authentication are not stored. `fetch()` responses have an empty destination and so do not match any of the routes above. Photos (`/api/photos/<hash>`) are public and their URL contains the content hash, so they may be stored. HTML containing the logged-in header (`pages`) and `reads`, where a contact's address appears in the URL, are cleared on logout (`useSignOut`). When logging out offline, saved tool pages are not cleared, since they cannot be re-fetched.
- Exceptions are two public lists that look the same to everyone: `GET /api/news` and `GET /api/posts`. They use NetworkFirst (gives up after 6 seconds, `reads`, 7 days, 60 entries) and keep the last response. When there is no signal, or the server returns 5xx, that copy is returned. The response gets an `x-saved-at` header with the time it was fetched (the saved response's `Date`), and the screen shows "Saved on this device at …" (`src/ui/SavedCopyNote.tsx`). Because `/api/news`'s `since` changes on each call, all entries share one saved key. When the browser's own HTTP cache answers offline (`/api/news` can be reused for 2 minutes), the worker adds no mark, so the screen checks the response's `Date` and shows it the same way (`src/lib/savedRead.ts`).
- Precache (`offline.html`, SVG, and the JS/CSS the tool pages need) is downloaded at install for everyone. What they need comes from Vite's manifest: the entry and the layout, and each tool page with what it loads later (the QR scanner on `/pay`, for example) (`src/lib/precachePlan.ts`). Languages other than Japanese are left out and go into `assets` when picked (`PRECACHE_SKIP`). Leaflet for `/map` is included: "Save now" saves the shelters, so a device that never opened `/map` online still shows the map and its shelters offline. The background map tiles show only for areas viewed online before. A tool page with no module fails the build, and so does a precache over 2.25 MiB (`PRECACHE_BUDGET_BYTES` in `vite.config.ts`; measured at 2.12 MiB on 2026-12-10, Leaflet 0.16 MiB of it).
- The manifest (`public/manifest.webmanifest`): shortcuts are donate in bulk, pay, anpi check-in, disaster alerts, and receive. The share sheet (`share_target`, GET) opens shared addresses or payment URI text at `/pay?to=…`. `launch_handler` uses an open window (`navigate-existing`). The notification badge and the manifest `monochrome` icon are `public/icon-monochrome.svg`.
- When offline, links to tool pages use full document navigation rather than client-side navigation. Client-side navigation fetches page data, which fails offline.
- "Offline" means `navigator.onLine` is false, or a HEAD request to `/manifest.webmanifest` does not return the manifest within 6 seconds (`src/lib/useOnline.ts`). On a shelter Wi-Fi with no internet, or a signal that connects but never answers, `navigator.onLine` stays true, so the header said "Online" and links waited on a client-side navigation that never came back. The check runs on page load, on `online`, and when the screen is returned to; while it fails, it runs again every 15 seconds. Cloudflare serves this file without running the Worker, and no worker route answers it. A shelter's login page answers every request with HTML, so an answer that is not the manifest counts as offline. The header badge, the forms' submit buttons and the links above all use this check.

### What works and does not work offline

Goal: even without signal, show users that "you sign and queue now, and the same transaction cannot land on the ledger twice," and when the information on screen was read. The ledger cannot be read offline, so anything that cannot be read is shown as unreadable.

| Item                                                | Offline                                                                                                                                                        | How to check                                      |
| --------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------- |
| Tool pages (the 10 above)                           | Open. Header shows "offline · saved: ~ ago" (from the saved copy's `Date`)                                                                                     | Production build with `context.setOffline`        |
| Other pages (`/relief`, `/give`, `/c/…`, etc.)      | If opened before, a saved copy for up to 24 hours. Donation box list and boxes come from fate's IndexedDB cache (7 days). If nothing is saved, `/offline.html` | —                                                 |
| Balance                                             | `/wallet` shows the last balance seen and the amount still signable, marked "checked ~ ago"                                                                    | Same as above                                     |
| Signing a payment                                   | Ticket-based `Payment` (up to the limit). Used Tickets are removed from the record                                                                             | Same as above, two devices                        |
| Receiving                                           | Read the QR with the camera, check signature, destination, and amount, and hold it as "unconfirmed"                                                            | Fake camera (`--use-file-for-fake-video-capture`) |
| Later sending                                       | A device that regains signal first sends. Simultaneous sends still land on the ledger only once                                                                | Two devices returning at the same time            |
| Anpi, proxy reports, and posts                      | Signed and held; also resent through Background Sync. Posts with photos are not possible                                                                       | —                                                 |
| Reading disaster alerts, board, and contacts' posts | Lists read once can be shown for up to 7 days, marked "saved on this device at ~." Filters never viewed before cannot be shown                                 | Production build with `context.setOffline`        |
| Proxy relief claim                                  | Sign a claim saved at `/proxy` and show it as QR. Anyone can relay it through `/receive`                                                                       | testnet                                           |
| Ledger reads (box balance, receipt, hanko)          | Not possible. Shown as "cannot read offline"                                                                                                                   | —                                                 |
| Capacity                                            | The holdings box uses about 5 MB of `localStorage`. When full, new items are refused with a reason shown                                                       | Unit tests                                        |

## Anpi and proxy reports

- Text is lines separated by newlines: `xrp.eco/anpi/v1`, address, status (`SAFE` / `NEED_HELP` / `EVACUATED`), unix seconds, a short message (up to 60 characters). It is signed with the device key, and `{ m, s, k }` (text, signature, public key) is passed by QR or to the server.
- Anyone can verify: the heading matches, the status is one of the three, the time is no more than 10 minutes ahead of now, and the address derived from the signing public key matches the address in the text.
- The server's `anpi` table has one latest row per address. It overwrites only when `at` is at least the existing row's `at`.
- Proxy reports: heading `xrp.eco/anpi-proxy/v1`, the proxy's address, status, time, message, the person's name (up to 40 characters), and relationship (`FAMILY` / `FRIEND` / `NEIGHBOR` / `CAREGIVER` / `OTHER`). Stored in KV per proxy, with the person's name, for 90 days, and looked up by name, absorbing differences in full-width characters and spaces. The signature shows only which address reported; the name and relationship are self-declared.

## Board and photos

- Post text is `xrp.eco/post/v2`, address, kind (`NEED` / `OFFER` / `INFO` / `SAFE`), time, place, prefecture, photo hash, and body (up to 280 characters), joined with newlines. The body is last, so it is unambiguous even if it contains newlines. v1 posts are also read. Signature and time (up to 10 minutes ahead) are verified.
- Both the list (`/board`) and `/board/<id>` check each post's signature in the browser with `checkPost`, and that the signed content matches the post the server returned (`postSignatureOk`). If not, the post shows "The signature does not match". There are two badges, the signature and a content warning (only for `caution` and `flagged`), and neither says the post is on the ledger.
- Before signing a report or a photo post, the app reads whether the account is open on the ledger (`signIfAccountOpen`); if not, it stops before the passkey prompt and points to `/wallet`.
- Posts, reports, staff verdicts and author choices live in D1, photos in R2; nothing is written to the ledger (no Memo either). The banner above the list (`pages/board.tsx`) and the signature badge (`src/social/postCardView.ts`) say posts are signed with the poster's wallet key and are not on the ledger. The content heuristic (`evaluatePostTrust`, `src/social/moderation.ts`) sits in the details, labelled as unrelated to the signature.
- On narrow screens the list comes first, and the compose panel opens from a "Post" button. The first load reads 50 posts (`BOARD_PAGE`), and there is one "more" button (`moreAction`, `src/social/boardFeed.ts`): it shows what is loaded, then loads older posts, then disappears. The search box names what is searched: post text, prefecture and address (`boardSearchPlaceholder`). The place label does not repeat the prefecture (`placeLabel`), the time shows the absolute date next to "3h ago", and a "(verify and share)" link leads to `/board/<id>`.
- Photos are resized on the device to 1280 px on the long side and up to 1.5 MB, then stored at R2 `photos/<hash>` with the SHA-256 (uppercase hex) as the name. The server checks the format and computes the hash itself when storing. A post is refused if it does not match the hash in the signed text. Cover photos for donation boxes (`/api/campaign-photo`) require organizer login. The sent hash is not accepted; the server returns the hash it computed.

## Misinformation reports

- Anyone with a wallet can report another person's post as possible misinformation. The report text is `xrp.eco/report/v1`, address, post id, and unix seconds, joined with newlines and signed with the wallet key (`src/social/report.ts`). `POST /api/post-reports` accepts it only when the time is within 10 minutes either way and the signature matches, and keeps one row per (post, address) in the `post_report` table. A second report from the same wallet does not add to the count. A report on one's own post returns 409; on a missing post, 404. If the signing address is not a funded account on the ledger, it returns 403: bare keys cost nothing to make, so this stops three throwaway keys from putting a caution label on someone else's post.
- Reports never hide or delete a post. `GET /api/posts` returns each post's report count (`reports`) and the staff decision (`verdict`), and three or more reports raise its trust level to `caution`. Staff (`admin`/`staff`) decide from "Reports to review" on the board: mark it as misinformation (`confirmed`, it becomes `flagged`) or dismiss the reports (`dismissed`, reports no longer raise it) (`PUT /api/post-reports`, `post_review` table). A decision can be changed later.

## Post page and author page

- `/board/<id>` shows one post: its full text, photo, place and report count, plus the result of checking its signature in the browser (`checkPost`, verifiable without relying on the server) and a link and QR code to share it. Each post's time on the board opens it.
- `/board/author/<address>` gathers one person's posts. It lists them only when that person chose to make them public, and each post's address links to it only then; otherwise it says they have not. Posts on a disaster board mention where people are and who is home, so gathering one person's posts is theirs to allow.
- The choice text is `xrp.eco/author/v1`, address, `public` or `private`, and unix seconds, joined with newlines and signed with the wallet key (`src/social/author.ts`). `POST /api/post-authors` accepts it only when the time is within 10 minutes either way and the signature matches, and keeps it in the `public_author` table. A choice signed before the stored one is ignored, so an old copy of "public" sent later cannot bring it back. `GET /api/posts` adds `authorPublic` to each post.
- The posts themselves are public, also through `/api/posts?author=`. The choice decides whether the app gathers them on one page and links to it from each post.

## Deletion

- Anpi, posts, and photos have no retention period, and no cron deletes them; only the author can remove them. Proxy reports expire in KV after 90 days unless deleted earlier by the proxy.
- The deletion text is `xrp.eco/delete/v1`, address, kind (`anpi` / `post` / `proxy-anpi`), id (address for anpi, post id, or the person's name for proxy), and unix seconds, joined with newlines, and signed with the key that signed the original item (`src/social/deletion.ts`). `DELETE /api/anpi`, `/api/posts`, and `/api/proxy-anpi` remove the D1 row or KV value only when the time is within 10 minutes either way and the signing address matches the item's address (the proxy's address for proxy reports). Items from other addresses return 403; if already gone, 200. Anpi and proxy reports newer than the deletion text are not removed (409).
- Deleting a post also removes the reports on it and the staff decision.
- A post's photo is also removed from R2 if no other post, donation box cover, or spending report uses the same hash.
- After deletion, a tombstone (a hash mixed with `ECO_CHALLENGE_SECRET` and the time) is kept in the `deletion` table. Copies of the same item signed before that time (QR carried by someone, held in the outbox) are refused with 400. No plaintext name or address remains in the tombstone.
- Deletion works only when there is signal (the button cannot be pressed offline). It does not reach copies others already saved, or photos already in the browser (they are served as immutable).

## Disaster alerts

1. `crons/_news.ts` (every 5 minutes, called from `crons/periodic.ts`) fetches four JMA feeds (the disaster information XML for ad hoc alerts and for earthquakes and volcanoes, and the bosai earthquake list and tsunami list) and the RSS of the FDMA disaster list in parallel. Each has an 8-second timeout, and uses edge cache and the previous `ETag` / `Last-Modified` for conditional GET. If nothing changed, failed, or cannot be read, it does nothing.
2. It parses with pure functions. Prefecture comes from the first two digits of the issuing office code or the JIS earthquake code. Tsunami and volcano items are treated as nationwide. FDMA damage reports get severity 1 and the prefectures their titles name (typhoons, heavy rain and volcanoes name none and are treated as nationwide).
3. Severity is decided by fixed phrases in the body: 3 emergency (special warnings, danger warnings, landslide warnings, intensity 5-lower or higher, tsunami warnings, eruption alerts, eruption warnings for the resident area), 2 warning, 1 information, 0 (lifts and advisories only; saved only).
4. Warnings and landslide warnings are overwritten as the "current state" per issuing office. Earthquakes and tsunamis keep the latest report per `eid`; FDMA damage reports keep one row per disaster (the RSS guid, dated by its first report; the RSS can lag the list page, so the report number is cut from the title and the linked list has the newest report); others use the Atom entry id. Only new or changed rows are upserted, and rows older than 30 days are deleted.

| Table               | Intent                                                                                                                                                                                                 |
| ------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `news`              | One item. Prefectures are in the form `\|熊本県\|大分県\|`; nationwide is empty. Severity, `notifiedAt` (time the push was sent)                                                                       |
| `news_feed`         | Conditional GET values per feed. Written only when the feed changes                                                                                                                                    |
| `push_subscription` | Push subscription. Only endpoint, keys, prefecture, and `alerts` (whether the device takes alerts and account notices; false for a device with only the monthly reminder). No account, IP, or location |

Delivery:

- List API: severity 1 or higher, newest first, up to 200 items. Filtering by prefecture also includes nationwide items. Cached with `max-age=120`, `stale-while-revalidate=300`.
- Open tabs: sends an empty "changed" message to the live stream topics `news:<prefecture>` and `news:all`. The page refetches on receipt. Up to 256 subscriptions per topic.
- Closed devices: Web Push (aes128gcm, VAPID). Severity 3, published within 30 minutes of first seen, and only items not yet sent. One message per subscriber per run (latest item plus "n others"), TTL 1 hour. The cron queues publications in the Queue (`queues/news-push.ts`), and writes `notifiedAt` after queuing succeeds (if queuing fails, nothing is written and it queues again next time). The consumer sends to subscribers 25 at a time in endpoint order, and queues the next message carrying the last endpoint, so one run never hits Workers' subrequest limit regardless of subscriber count. If a message fails midway, the Queue redelivers from the same page (notifications with the same `tag` merge into one on the device). Subscriptions returning 400 / 404 / 410 are deleted; 401 is deleted only when a subscription in the same run succeeded. 429 / 5xx are not retried (a late emergency alert is not useful). Endpoints are accepted only over https from known push services, so the cron cannot be used as a relay to arbitrary URLs. Without VAPID keys, ingestion continues without sending.
- Tapping the notification opens only a same-origin path (default `/news`). Notifications are shown even if the push content cannot be read (because a worker that shows nothing causes Chromium to revoke permission).

```mermaid
sequenceDiagram
  participant T as cron (every 5 minutes, crons/_news.ts)
  participant J as The four JMA feeds and the FDMA RSS
  participant DB as D1
  participant LV as live stream
  participant Q as Queue (news-push)
  participant C as consumer (queues/news-push.ts)
  participant P as Push service
  T->>J: Conditional GET (ETag and Last-Modified)
  J-->>T: Content only for feeds that changed
  T->>DB: Upsert new and changed rows, delete rows older than 30 days (feed validators in the same transaction)
  T->>LV: Send "changed" to each prefecture's topic
  opt Severity 3, first seen within 30 minutes, notifiedAt empty, VAPID keys set
    T->>Q: startPushes (first page, after is empty)
    T->>DB: Write notifiedAt after the enqueue succeeded
    loop Subscribers 25 at a time (one page per message)
      Q->>C: Message (25 endpoints after "after")
      C->>DB: Read 25 subscribers with alerts true in endpoint order
      C->>P: Web Push (aes128gcm, VAPID) to subscribers whose prefecture matches
      P-->>C: 400, 404 and 410 delete the subscription. 401 deletes only if some push in the same run was delivered
      C->>Q: If 25 were read, enqueue the next message with the last endpoint as "after"
    end
  end
```

## Domain and trust levels

The `[[ACCOUNTS]]` in `xrp-ledger.toml` declares "accounts operated by this domain's operator," so xrpeco lists only the accounts it runs: its verifier (`XRPL_VERIFIER_SEED`) and, on testnet, its faucet (`XRPL_FAUCET_SEED`). Donation boxes are operated by their organizers' keys and are not listed.

- The hourly sweep (`crons/_verifier.ts`, `src/xrpl/verifierSweep.ts`) keeps the verification account's `Domain` synced to the first host in `AUTH_ORIGINS` and deletes verifier-issued credentials left unaccepted for over 1 hour ([tx/credentials.md](tx/credentials.md#verifier-credential-sweep-and-domain-sync-cron)). The toml lists the account and the account points to its domain, so explorers can verify both directions. When the domain moves, the next sync moves `Domain` too.
- The toml has CORS `*` and a 5-minute cache. `ETag` is the `hono/etag` default (a strong ETag from the SHA-1 of the body), and a match returns 304.

`/api/domain` returns only the two-way domain verification status.

| Item                 | Condition                                                                                 | What xrpeco guarantees                              |
| -------------------- | ----------------------------------------------------------------------------------------- | --------------------------------------------------- |
| `status: verified`   | Organizer placed a toml on their domain, and the account's `Domain` points to that domain | The domain owner and the account owner are the same |
| `status: unverified` | Only one side. `Domain = xrp.eco` falls here (xrpeco does not list boxes in its toml)     | Nothing                                             |
| `status: none`       | No `Domain`                                                                               | Nothing                                             |

## AI agent, MCP, and x402

```
User ─question→ /api/agent ─(up to 3 rounds / 6 tool calls)→ tools ─read→ D1 (campaign_ledger, campaign_update, campaign_payee, news) / ledger / shelters
                    └─answer streamed by a call without tools→ screen ─(unsigned donation)→ user signs with passkey
External program ─→ /mcp (tools only; does not sign)
External program ─→ /api/agent-feed (free, CC0) → donation box feed
/call video relay ─→ /api/call/ice?paid=1 ─402 invoice→ payment (testnet, 0.05 XRP) → TURN credentials
```

- Chat has 15 tools (`chatTools`): find donation boxes, details of one box, disaster alerts, nearby shelters (5 within 3 km), transaction check (`verify_tx`), transaction explanation (`explain_tx`), prepare donation, `simulate_tx`, judging eligibility for support, checking misinformation, app guide (`app_guide`), where my donations went (`my_gifts`, reads only public addresses), the safety report of a given address (`read_safety_report`, which cannot search by name), the state of the relief escrows (`relief_status`), and XRPL documentation search (`search_xrpl_docs`). `/mcp` has these 15 plus `disaster_info`, `read_xrpl_doc`, `batch_query`, `describe_api`, and `run_code`, for 20, plus `account_info`, `tx`, and `decode` from xrp-dev. It does not expose resources or prompts.
- `/mcp` uses MCP 2025-06-18 (the latest accepted by xrp-dev/mcp; the stateless 2026-07-28 version is not yet supported). `initialize` returns `instructions`: sentences a client can hand its model, saying that the tools only read, which tool to start with, and where the HTTP API for the same data is (`/api/openapi.json`). Every tool has `readOnlyHint: true`, `destructiveHint: false`, `openWorldHint` (whether it reads outside sources such as the ledger or JMA), and a `title`. xrpeco tools provide `outputSchema` (built from each tool's `output` valibot schema; this also constrains the return type of `run`), and return results both as JSON text and as `structuredContent`. Since 2025-06-18 requires an object at the root, `find_campaigns`, which returns a list, wraps it as `{ result: [...] }`. The `tx` and `account_info` tools from xrp-dev read the node that keeps the whole history first, as `verify_tx` does (the default node forgets a transaction within hours and then says one that is on the ledger does not exist).
- Code Mode and batching (`src/agent/codemode.ts`, `src/agent/tools.ts`):
  - `run_code`: runs model-written async JavaScript inside a QuickJS-WASM sandbox via `@earendil-works/pi-codemode` (`InlineCodemodeSandbox` + `quickjs-wasi` `CompiledWasm`). Unlike Cloudflare's `@cloudflare/codemode` (`worker_loaders` / Dynamic Workers, Workers Paid only), it bundles as a static `.wasm` module inside the Worker (1.72 MiB gzipped total). Inside the sandbox, only the read-only `batchable` tools are reachable via `await tools.<name>(args)` (`prepare_donation`, `batch_query`, `run_code`, and raw xrp-dev tools are excluded), and there is no `fetch`, timer, filesystem, or `WebAssembly`. Caps: 8,000-char code, 6 tool calls (including under `Promise.all`), 300-poll interrupt budget, 16 MiB heap, 10 s deadline, 32,000-char serialized return value, and 50 lines / 8,000 chars of logs. Failures come back in a form the model can fix: a script exception carries the line of its own code (`(line 3)`), a timeout says whether the CPU budget (interrupt budget) or the deadline (waiting on a slow tool) ran out, and no host stack is returned. `describe_api` given a name it cannot serve answers with that name and the names it can.
  - `describe_api` and `batch_query`: `describe_api` returns the types (arguments and results) of read tools as TypeScript declarations, and `batch_query` remains the zero-WASM fast path running up to 6 calls together. Arguments like `{"$ref": "/0/0/id"}` point to a previous call's result with a JSON Pointer and wait for that call (only earlier numbers; others run in parallel). `prepare_donation` cannot be called from either.
  - One `/mcp` request may read at most 24 pages of account history through `my_gifts` in total (`MCP_HISTORY_PAGES`, two full `my_gifts` answers), shared by every call in `batch_query` and `run_code`. A `my_gifts` call past the allowance is refused, and a recipient box past it is answered without its sponsor-match marks. The rate limiter counts one request as one, so batching cannot multiply the reads.
- Tool answers (`src/agent/tools.ts`):
  - `find_campaigns` returns 10 boxes per page, newest first, and `offset` (10, 20...) reads the next page. Closed boxes (closed by the organizer, or a `RELIEF` box past its deadline; `prepare_donation` and `/give` refuse them) come back only with `includeClosed`. Each row has `closed` and `deadline`. `/api/agent-feed` returns every box, closed ones too.
  - `find_campaigns` and `get_campaign` return RLUSD received and paid out as `receivedRlusd` and `paidOutRlusd`, apart from the XRP fields and never added to them. The RLUSD balance is not returned, because the ledger index does not hold it.
  - `get_campaign` returns the trust signals the box page shows: the number of payouts no report cites (`unreportedPayouts`, XRP and RLUSD apart), the number of reports (`reportCount`), each report's signature check (`signature`: `checked` when the box key signed its contents, `failed` when another key did, `missing` when no proof was kept), its IPFS copy (`ipfs`), and the thank-you crane (`crane`: `held` when accepted, `offered` when issued but not accepted, `none`, or `unknown` when the ledger could not be read).
  - `prepare_donation` returns `signUrl` (`/give?amount=...&to=...`), so a client without its own signing screen can hand off to the app's donation basket. The drafted tx has no Account, Fee, Sequence or LastLedgerSequence; a wallet that signs it directly fills them in. RLUSD gifts are made on the box page.
  - `simulate_tx` returns a forecast only. `wouldSucceed` says whether the transaction would end `tesSUCCESS` on the current open ledger. Nothing is applied or validated, so the MCP answer has no `applied` or `validated` (`/api/simulate` always returns both as false).
  - The `initialize` `instructions` and `/llms.txt` (the `/mcp` description) list every tool with one example of its arguments (`TOOL_GUIDE`; each example is typed by the tool's arguments).
  - A rate-limited `/mcp` call gets 429 and `retry-after` with a JSON-RPC error (`{"jsonrpc":"2.0","id":null,"error":{"code":-32000,...}}`) (`middleware/03.limits.ts`), because an MCP client reads only JSON-RPC. Other routes answer `{ "error": "rate_limited" }`.
- Screen: every page except `/agent` has a floating button, and pressing it opens the same chat in a dialog. It does not load until first opened, and once opened it stays even if closed, so answers keep streaming. Voice input and reading answers aloud use the browser's Web Speech API (`src/agent/speech.ts`); no audio is sent to xrpeco's servers (recognition runs in the browser, so it does not work on devices that do not support it). There is a "larger text" toggle and a display that shows the start of the answer first and lets you expand the rest.
- Conversation state is not kept on the server. The browser sends history, so fake answers can be injected. The server uses only the last user message and the 7 messages before it. The earlier 7 are cut to 600 characters each and passed to the model as quotes inside one user message labeled "unverified." They are not passed as answers or tool results, and roles such as `tool` are discarded (`src/agent/history.ts`). The first tool call forces tool use. The answer is streamed from a call without tools.
- When no model is available, the tools alone return the search results and reasons for donation boxes, and each row has a "prepare" button that calls `/mcp` to prepare the donation. Donations work even without a model.
- Preparing a donation takes the donation box id and reads the destination from D1 (not from the model's text). Only `RELIEF`, up to 100 XRP. The screen checks the destination and limit again before showing the sign button.
- x402: testnet only, for the `/api/call/ice` video relay only. The facilitator runs inside the server. Verify works offline (signature, destination, exact XRP amount, no partial payments, paths, or `SendMax`, and `InvoiceID` = SHA-256 of the invoice id). Settle sends the payer's own signed blob. Binding `InvoiceID` prevents reusing one payment for another invoice. The app's screen does not pay; payment is made by an external client that supports x402.
- Location is rounded to about 100 m before being passed to tools.

The video relay payment (`GET /api/call/ice?paid=1&mode=video`, only while a TURN relay is available).

```mermaid
sequenceDiagram
  actor C as External client that supports x402
  participant S as /api/call/ice
  participant F as Built-in facilitator (src/call/x402.ts)
  participant L as XRPL testnet
  participant T as Cloudflare TURN
  C->>S: GET (no payment signature)
  S-->>C: 402 and PAYMENT-REQUIRED (0.05 XRP, destination, invoiceId)
  Note over C: Signs a Payment whose InvoiceID is the SHA-256 of invoiceId (with Fee and LastLedgerSequence)
  C->>S: GET (PAYMENT-SIGNATURE carries the signed blob)
  S->>F: verify (signature, destination, exact XRP amount, no partial payment or paths, InvoiceID)
  F-->>S: valid (nothing is sent to the ledger yet. Works offline)
  S->>T: Create TURN credentials (3 hours)
  T-->>S: iceServers
  S->>F: settle (submits the payer's blob unchanged)
  F->>L: Payment
  L-->>F: tesSUCCESS (validated)
  S-->>C: 200 with iceServers and PAYMENT-RESPONSE
  Note over S,L: The credentials go out only after settle succeeds. The same signed Payment cannot be used again (the invoice is single use)
```

## Proxy and delegation

- Paper vouchers (for people without a wallet): a supporter creates an `EscrowCreate` with only one store as the destination. It is conditional on PREIMAGE-SHA-256, and `CancelAfter` is 7, 30, or 90 days. The answer is printed as a QR with the person's name; the store reads it and sends `EscrowFinish`. The money can go only to the designated store, and only once. Anyone who knows the answer can send `EscrowFinish`, but whoever sends it, the money goes to the store. The answer is also kept on the supporter's device so it can be reprinted. If unused, the supporter takes it back after `CancelAfter`. Checks can be cashed at any time, and SignerList would give control of the other account, so neither is used.
- Delegation of payments (for people with wallets, such as family or box staff): the owner grants only `Payment` permission to one address with `DelegateSet`. An empty permission list revokes it. The delegate signs their own `Payment` with `Account` = owner and `Delegate` = themselves, with their own key, and pays the fee. They cannot change keys or settings. Signers do not sign `DelegateSet` other than for `Payment`, or for themselves, and sign for another person's `Account` only as a delegated `Payment`. The ledger has no amount limit, so the screen (`src/ui/Delegation.tsx`) confirms the grant and revocation in a confirmation dialog, and asks again when the amount is large (`isLargePayment`).
- Why not use RegularKey for delegation: a key set with `SetRegularKey` can sign any transaction on that account (full transfers, changing keys, even deleting the account). It cannot be limited by scope or amount, and there is only one slot. Relief claims by proxy can be made without handing over a key (the proxy sends `EscrowFinish` from their own account, the ledger checks `ECO_DAIRI`, and money goes only to the household). Payment delegation needs only `DelegateSet` granting `Payment` alone (`PermissionDelegationV1_1` is enabled on mainnet). So the signing check refuses `SetRegularKey`, and if an account has a RegularKey, the screen shows "another key can move money."
- RegularKey is also not used for changing the person's own key. Anpi, posts, and deletion requests use the address derived from the signing key as the person's mark, and this can be verified offline when handed over by QR (`verifyMessage`). With a RegularKey, the signing key and the address differ, and that link can be confirmed only by reading the ledger. When a device is replaced or lost, the same key is restored from the backup (Secret Numbers, family seed, or words) (`/wallet`, "Restore wallet from backup"). Since it is the same key, the same address opens, and any credentials and escrows to that address are received as before. Because there is no way to stop a lost device's key, the screen advises moving to a new wallet if others might be able to open it.

## Vouchers and disaster certificates

- Vouchers are issued as MPTs from a dedicated voucher issuer account (`/vouchers`) separate from the donation box account (`campaign.account`), with `CanLock`, `RequireAuth`, `CanTransfer`, and `CanClawback` and up to 1024 bytes of metadata. They are separate for three reasons: on one account, donations and the reserve for paying out vouchers would mix, the account receiving donations would also issue a prepaid payment instrument, and the box key would also hold the power to claw vouchers back from holders. The box does not issue: the organizer's screen (`src/ui/organizer/FundVoucherIssuer.tsx`) has only a form that sends funding to the issuer and a link to `/vouchers`, and `fundVoucherIssuerTx`, which builds that payment, refuses an issuer that is the box's own account. The metadata links to `/vouchers?issuer=<issuer>` (`voucherProgramLink`) and is read directly from the issuer's `account_objects` (`mpt_issuance`) via `readProgramVoucher` (legacy box-linked `readCampaignVoucher` remains readable for compatibility). Funding transfers from a donation box to the voucher issuer carry a structured `xrp.eco/voucher-fund/v1` memo (`{ box, issuer, note? }`) verified on `/vouchers` and the box page (`voucherFundingTransfers`).
- Proof is a Credential. Meaning is determined by issuer and type, so the screen shows a type's name only when it comes from the account that should issue it (`src/xrpl/issuers.ts`, `/api/issuers`). Voucher issuers issue `ECO_UKETORI` (voucher recipient) and `ECO_SHOP` (participating store). Disaster certificates (罹災証明, disaster victim certificate) are issued per disaster as `ECO_RISAI_<event>`, and only municipalities issue them. A credential is not valid until the recipient runs `CredentialAccept`.
- Residence is Credential `ECO_JUMIN`. A (mock) identity verification counter checks the signing certificate on a My Number Card or the IC chip of a driver's license, or a staff member checks a resident record (住民票) copy. A (mock) municipal resident register (`/api/authority`) then issues a record with only the ward code, method of verification, and date. The link between a person and a wallet is kept by the certifying body in its record (`register_binding`) as an HMAC of name and date of birth, and is not written to the ledger. The design is in [identity.md](identity.md).
- Only accounts the issuer authorized can hold vouchers (`tfMPTRequireAuth`. The ledger enforces only the authorization; the issuer screen checks the credential (`allowHolderTx`); [tx/tokens.md](tx/tokens.md#vouchers-mpt)). The opt-in button shows only to an account that accepted the issuer's `ECO_UKETORI` or `ECO_SHOP` (`readCanHold`). Holders whose credential expired or was deleted are listed on the manage screen, and the organizer withdraws their allowance with the wallet in the browser (`withdrawHolderTx`).
- The shop signs a redemption Batch and the issuer adds its `BatchSigners` signature: the vouchers and count × face value in XRP swap in one Batch ([tx/tokens.md](tx/tokens.md#vouchers-mpt)). The request names both accounts' next Sequence, so before signing the issuer's screen checks that both are unchanged; if not, it sends nothing and asks the shop for a new request (`readRedemptionCurrent`). Only legacy issuances without face value (0x62) are paid by an amount the organizer enters (`canPayReturn`).
- Expiry (optional) is written as `ai.expires` in the XLS-89 metadata; after it, the organizer locks the whole issuance once with `tfMPTLock`, then claws back the unused balance of every holder but a registered shop (Batch `INDEPENDENT`; [tx/tokens.md](tx/tokens.md#vouchers-mpt)). Holders are read from their `MPToken` objects on the ledger (Clio's `mpt_holders`), not from payment history.

What "take back expired vouchers" decides.

```mermaid
flowchart TD
  A["Organizer's screen: read ai.expires and the issuance-wide lock (lsfMPTLocked)"] --> B{"An expiry is set and has passed"}
  B -->|no| X["Offer no clawbacks (the screen builds no Clawback)"]
  B -->|yes| C["Read every MPToken of this issuance with Clio's mpt_holders (all pages on one ledger; accounts paid only by another holder show up too)"]
  C --> S["Holders of the issuer's accepted, unexpired ECO_SHOP are the registered shops"]
  S --> E{"Per holder: balance above 0 and not a registered shop"}
  E -->|no| Y["Not a target (a shop's vouchers are paid back in XRP at face value)"]
  E -->|yes| F["Build a Clawback for the exact balance"]
  F --> L{"The issuance is not locked yet"}
  Y --> L
  L -->|yes| M["Put one MPTokenIssuanceSet (tfMPTLock, no Holder) first"]
  L -->|no| G
  M --> G["Sign with the issuing account's key (the organizer's wallet) and send 8 at a time in a Batch INDEPENDENT"]
  G --> H["If one holder spent down to zero the others still go through. Once the lock lands, holders cannot pay each other even if a clawback is left. Each inner result is checked one by one"]
```

The ledger transaction is in [tx/tokens.md](tx/tokens.md#vouchers-mpt).

## Ledger reconciliation

`vpx tools/audit.ts [--url …] [--node …] [--out audit.json]` uses neither D1 nor the app's keys. From the ledger alone, it recounts relief grants (`readReliefGrants` and `verifyGrant`) and donation box totals (`toFlows` and `summarize`, up to `indexedLedger` shown by `/api/agent-feed`), and compares them with the claims made by `/api/relief-ledger`, and `/api/agent-feed` (`tools/auditReport.ts`). The report's SHA-256 is signed with the XRPL key (`AUDIT_SEED`, or a throwaway key if absent), and `--check` verifies it. Results are `CLEAN`, `PARTIAL` (some boxes could not be recounted), or `FINDINGS` (mismatch; exit code 1). Published reports are in `public/audit/`, and `/status` shows the command and hash under "check it yourself."

```mermaid
sequenceDiagram
  actor A as Auditor (vpx tools/audit.ts)
  participant S as The app's public APIs (/api/agent-feed, /api/relief-ledger)
  participant N as XRPL node with long history (Clio)
  A->>S: Fetch the box list with totals and the relief grant claims
  A->>N: readReliefGrants (recount grants from the donors' account_tx)
  loop Each box (4 at a time, only boxes with an index)
    A->>N: account_tx (up to 50 pages)
    A->>A: Recount totals with toFlows and summarize
  end
  A->>A: Check grants against the public rules with verifyGrant, and compare the claims with the ledger
  A->>A: Decide the result (CLEAN, PARTIAL, FINDINGS)
  A->>A: Sign the report's SHA-256 with AUDIT_SEED (or a one-off key)
  A-->>A: Write audit.json, .sha256 and .sig.json. Exit code 1 for FINDINGS. Nothing is sent to the ledger
```

## Four layers of disaster relief

The flow of funds for `/relief`. Threats and remaining trust are in [security.md](security.md).

```mermaid
flowchart TB
  subgraph L1["Layer 1: eligibility verification"]
    G["Mock government ID bridge\n(resident ID → SHA-256 hash match, no PII published)"]
    C["XRPL XLS-70 CredentialCreate\n(ECO_RISAI_<event>, per-disaster eligibility credential)"]
    G --> C
  end

  subgraph L2["Layer 2: programmable relief payment (RLUSD)"]
    R["Rules engine (src/relief/engine.ts)\nRelief Act and Support Act grounds × certificate class × rebuild plan (statute)"]
    E["XRPL XLS-85 RLUSD TokenEscrow\nEscrowCreate (Amount=RLUSD IOU, Condition, CancelAfter)"]
    C --> R --> E
  end

  subgraph L3["Layer 3: multi-layer donor funding"]
    D1["National: Government of Japan (the state's share under the Support Act)"]
    D2["Prefectures: disaster victims' livelihood recovery support fund"]
    D3["International: International relief fund (mock)"]
    D1 --> E
    D2 --> E
    D3 --> E
  end

  subgraph L4["Layer 4: expiry and return & a unique strength of disaster relief"]
    F["Confirmed payment: EscrowFinish\n(destination fixed to the household. Anyone holding the claim code can send it. For older households only the household itself or a holder of ECO_DAIRI: enforced by the ledger via DepositAuth)"]
    K["Return after expiry: EscrowCancel\n(unclaimed RLUSD returns to each escrow's creator, anyone can submit)"]
    P["Offline settlement: XRPL Tickets (/pay)\n& proxy claims (/proxy)"]
    E -->|within deadline| F
    E -->|CancelAfter reached| K
    K -->|national share| D1
    K -->|prefecture share| D2
    K -->|international share| D3
  end
```

| Layer                                                     | On-chain (XRPL Testnet)                                                                                                                                                                                                                                                                                                                                                       | Off-chain (Cloudflare Workers / D1 / AI)                                                                                                                                                                                                                                                  |
| --------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Layer 1: eligibility**                                  | Mock municipal account `CredentialCreate` (`ECO_RISAI_<event>`) and household `CredentialAccept` (a second one for the same subject, issuer and disaster is refused by the ledger with `tecDUPLICATE` while the credential exists; no name or address on the ledger)                                                                                                          | Mock government ID hash match (prevents double claims from different accounts), resident reports (`reports`, information only)                                                                                                                                                            |
| **Layer 2: programmable payment**                         | `EscrowCreate` (RLUSD IOU, `Condition`, `CancelAfter`, JSON Memo `{ act, damage, donor, event, person, plan, use, yen, zone }`). The destination is fixed to the household at creation, and anyone holding the fulfillment (claim code) can send `EscrowFinish`. For older households, the account's DepositAuth limits it to the household itself and holders of `ECO_DAIRI` | Payment amounts computed by statute by the rules engine (`src/relief/engine.ts`); re-derivation check by `verify.ts`                                                                                                                                                                      |
| **Layer 3: multi-layer donors**                           | The state, the prefectures' fund and the international donor each create escrows to the same household **from their own accounts**                                                                                                                                                                                                                                            | Per-donor reservation, payment, and return aggregated from the ledger (`/relief`, `/api/relief-ledger`)                                                                                                                                                                                   |
| **Layer 4: expiry and return**                            | After `CancelAfter`, the ledger refuses `EscrowFinish`. `EscrowCancel` returns to the creator (the donor). Anyone can send it                                                                                                                                                                                                                                                 | A visitor can send `EscrowCancel` from their own passkey wallet with the row button. Once more than 60 seconds (`KEEPER_GRACE_SECONDS`) have passed since `CancelAfter`, the every-minute cron (`crons/relief.ts`) sends it from the return-agent account, 1–2 minutes after the deadline |
| **Information governance, AI, and ledger reconciliation** | XRPL cryptographic signatures on all board posts (`Ed25519`/`secp256k1`), signature on reconciliation reports (`tools/audit.ts` / `/status`)                                                                                                                                                                                                                                  | Bulletin board UI (`/board`), automatic misinformation monitoring, AI guardrails (`/agent`, `/mcp`)                                                                                                                                                                                       |

`GET /api/relief-ledger` builds its grant list from each donor's newest 5 history pages (1,000 entries) plus every escrow still open. Reading every whole history would pass the Worker's subrequest limit. When any donor has older history, `complete` is false and older claimed or returned grants are missing from the list. The page's escrow monitor, the MCP tool `relief_status` and `tools/audit.ts` show this. Only the duplicate check that decides a grant reads the whole history (up to 10,000 entries a donor), and it refuses when it cannot.

The eight actions of `POST /api/relief-ledger`. Every one signs with the demo keys the server holds (derived from `RELIEF_DEMO_SEED`), and runs on testnet only. Only staff (`staff` or `admin`) can do `code`, `credential`, `aftershock`, `escrow`, `topup` and `revokeProxy`. Anyone can press `claim` and `cancel`.

```mermaid
sequenceDiagram
  actor X as Anyone (household, proxy, visitor)
  actor S as Staff
  participant V as Server
  participant D as D1 (reserveResident)
  participant L as XRPL ledger
  alt claim (anyone)
    X->>V: createHash and the claim code
    V->>L: Read whether the Escrow is still escrowed (otherwise 409 not_claimable)
    V->>L: EscrowFinish (the household's key. For an older household the proxy's key with the ECO_DAIRI in CredentialIDs)
    V-->>X: The transaction hash (a validated result. The claim notification push is sent after the response)
  else cancel (anyone, after expiry)
    X->>V: cancel
    V->>L: Read whether any Escrow is due (otherwise 409 not_expired)
    V->>D: Reserve CANCEL_SLOT (409 cancel_busy if taken)
    V->>L: EscrowCancel for up to 20 (the keeper's key pays the fee. The money only goes back to the creator)
    V->>D: Release CANCEL_SLOT
  else code (staff)
    S->>V: createHash
    V->>V: Re-derive the claim code from the secret and return it only if it matches the ledger's Condition
  else credential or aftershock (staff)
    S->>V: householdId (credential also takes proxy)
    V->>V: Evaluate the household again (422 not_eligible if not eligible)
    opt credential, and the proxy is not the default proxy
      V->>D: Reserve PROXY_SLOT and count free proxy places on the ledger (MAX_PROXIES is 3)
    end
    V->>L: CredentialCreate ECO_RISAI_event. If the issuer has a SignerList, nothing is sent and the second signature is awaited
    V->>L: The household's CredentialAccept. For credential, the older household's proxy set-up (ECO_DAIRI, DepositPreauth, asfDepositAuth) follows
  else escrow or topup (staff)
    S->>V: householdId (escrow also takes again and fullTerm)
    V->>V: Evaluate the household again (422 not_eligible if not eligible)
    V->>D: Reserve the resident ID hash (never two at once. 409 already_open if taken)
    V->>L: After the pre-checks (next diagram), each donor signs EscrowCreate with its own key
    V->>D: Release the reservation if nothing was locked. If locked, keep it until the ledger shows it (2 minutes)
  else revokeProxy (staff)
    S->>V: The proxy's account (404 not_a_proxy if it is not one)
    V->>L: CredentialDelete ECO_DAIRI. If the issuer has a SignerList, wait for a second signature instead of sending
  end
```

The pre-checks for `escrow` (`createGrantEscrows`). Wherever it refuses, no donor has signed anything.

```mermaid
flowchart TD
  A["escrow: evaluate the household again and reserve the resident ID hash"] --> C{"The household has accepted this disaster's ECO_RISAI_event and it is unexpired (read from the ledger)"}
  C -->|no| R1["credential_required"]
  C -->|yes| H{"All three donors' account_tx were read"}
  H -->|no| R2["history_unread"]
  H -->|yes| OP{"There is an open grant for the resident ID hash (hasOpenGrant)"}
  OP -->|yes| R3["already_open"]
  OP -->|no| CL{"There is a claimed grant (hasClaimedGrant). Not checked when staff set again"}
  CL -->|yes| R4["already_paid"]
  CL -->|no| BU{"For each donor, is the remaining budget at least the layer's amount (budgetLeftMicro)"}
  BU -->|layer not covered| F["budget_spent in failed. That layer is not signed"]
  BU -->|layer covered| SG["The donor signs and sends EscrowCreate with its own account key"]
  SG --> OK["Return the escrows and claim codes that succeeded, and failed for the others"]
  F --> OK
  R1 --> REL["Release the reservation and refuse with 409"]
  R2 --> REL
  R3 --> REL
  R4 --> REL
```

## Statute-based payment rules

What `/relief` pays follows the statutes and each donor's published rule. No AI, report or score enters whether a ward is covered or what the national and prefectures' funds pay. The AI enters only the international relief fund's (mock) amount: the severity tier of the ward's score sets it at 100% to 200% of the published amount, at most 500,000 yen per household (method and grounds in [oracle.md](oracle.md)). The AI damage oracle (`src/relief/oracle.ts`) cross-checks the ward counts and gives that tier. An AI (Workers AI `@cf/meta/llama-3.3-70b-instruct-fp8-fast`, temperature 0) counts damaged homes in each synthetic geolocated report, and the app sums them per ward and runs the same statute rules. An attestation with the model, the SHA-256 of its input and output, the quake record and the formula version (`/api/relief-oracle`) is made once per event and kept in D1 (`relief_oracle`). Only the first write is kept, and it is never rewritten. Later grant memos carry its hash as `orc`. Verify and `tools/audit.ts` check the hash and recompute it, which gives PASS or DIVERGED. Where the AI's counts give a ward other statute grounds than the municipal tally, they show a note, not DIVERGED, because the tally decides which wards are covered. No satellite, flood-extent, land-temperature or weather data is used. The statute tables and the calculation are in `src/relief/law.ts`, each donor's share in `src/relief/engine.ts`, and the check against the ledger in `src/relief/verify.ts`. The articles were read on e-Gov (revisions in force up to 2026-11-02).

Whether a ward is covered (decided from the ward's damage tally):

| Statute                                                                                   | Provision          | Condition                                                                                                                                          | Code                           |
| ----------------------------------------------------------------------------------------- | ------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------ |
| Disaster Relief Act Order (322CO0000000225)                                               | Art. 1(1)(i)       | The ward's lost homes reach Appended Table 1 (30 to 150 by population)                                                                             | `reliefActGround` → 1          |
|                                                                                           | Art. 1(1)(ii)      | The prefecture's lost homes reach Appended Table 2 (1,000 to 2,500 by population) and the ward's reach Appended Table 3 (15 to 75)                 | `reliefActGround` → 2          |
|                                                                                           | Art. 1(2)          | Two half-destroyed homes, or three that cannot be lived in for now (flooded above the floor and the like), count as one lost home                  | `lostHomesEquivalent`          |
| Order of the Act on Support for Livelihood Recovery of Disaster Victims (410CO0000000361) | Art. 1(i) to (iii) | (i) the ward meets item 1 or 2 of the Relief Act Order; (ii) 10 or more homes destroyed in the ward; (iii) 100 or more destroyed in the prefecture | `supportActGround` → 1 / 2 / 3 |

What a household receives (Act on Support for Livelihood Recovery of Disaster Victims (410AC0100000066), Art. 3, yen):

| Certificate class                           | Basic     | Build or buy | Repair     | Rent (not public housing) |
| ------------------------------------------- | --------- | ------------ | ---------- | ------------------------- |
| Destroyed, demolished, long-term evacuation | 1,000,000 | +2,000,000   | +1,000,000 | +500,000                  |
| Large-scale half-destroyed                  | 500,000   | +2,000,000   | +1,000,000 | +500,000                  |
| Medium-scale half-destroyed                 | none      | 1,000,000    | 500,000    | 250,000                   |

- The added amount is the single highest of the ways the household plans to rebuild (Art. 3(3) and (6)). With no plan yet only the basic amount is paid, and a medium-scale half-destroyed home gets nothing.
- A one-person household receives three quarters of every figure (Art. 3(7)).
- Half-destroyed, semi-half-destroyed and partly damaged homes are not disaster-stricken households under this Act (Art. 2(ii)).

Each donor's share and published conditions (`DonorLayer.rule`, `DonorLayer.conditions`):

| Donor                                                                | Rule            | Amount                                                                                                                                                                                                                                                                                                          | Area                                             | Classes                                                                                               | Window (demo / production) | Use                                                              |
| -------------------------------------------------------------------- | --------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------ | ----------------------------------------------------------------------------------------------------- | -------------------------- | ---------------------------------------------------------------- |
| The state                                                            | `state_half`    | Half of the Art. 3 amount (the state bears half under Art. 18)                                                                                                                                                                                                                                                  | Every ward the Support Act covers                | Destroyed, demolished, long-term evacuation, large-scale and medium-scale half-destroyed (Art. 2(ii)) | 180 s / 30 days            | Rebuilding the household's life (the Act places no restriction)  |
| Disaster victims' livelihood recovery support fund (all prefectures) | `fund_half`     | The other half                                                                                                                                                                                                                                                                                                  | Every ward the Support Act covers                | Same as the state                                                                                     | 120 s / 14 days            | Same as the state                                                |
| International relief fund (mock)                                     | `non_statutory` | Aid the law does not cover, on top of the statutory aid, under the donor's published criteria, not a statute: 300,000 for half-destroyed and 100,000 for semi-half-destroyed; 100% / 125% / 150% / 200% by the ward's AI severity tier (0 to 3), at most 500,000 per household (`TIER_PERCENT`, `TIER_CAP_YEN`) | Only wards where the Disaster Relief Act applies | Half-destroyed, semi-half-destroyed                                                                   | 60 s / 7 days              | Emergency supplies, multilingual and proxy support, medical care |

- Household cap: one evaluation pays a household at most 3,000,000 yen across every donor, 2,250,000 yen for one person (`HOUSEHOLD_CAP_YEN`, `householdCapYen`). That is the Support Act's highest amount (Art. 3(2), (3) and (7), [e-Gov](https://laws.e-gov.go.jp/law/410AC0100000066)). Donors pay in order from what is left under it.
- Who enforces each condition: the ledger enforces the window (`CancelAfter`), the household as the only payee (`Destination`) and the return to the donor that locked the escrow. The app applies the area, the classes and the household cap before any escrow exists, and Verify recomputes them with the same code (`coversZone`, `evaluateEligibility`). The use is only recorded (memo `use`); nothing enforces it once the household has the money.

- Yen become RLUSD at 1 RLUSD = 1 US dollar = 158 yen (`YEN_PER_RLUSD`, the Minister of Finance's reporting-ordinance rate for December 2026 as the Bank of Japan publishes it; [references](references.md#relief-sources)), rounded to the cent.
- Testnet escrows lock 1/10000 of the amount (`TESTNET_RLUSD_SCALE`). The amounts shown and computed are not scaled.
- Ward populations are the 2020 census. The ward and Tokyo damage tallies, and each household's certificate class and rebuild plan, are synthetic (`src/demo/scenario.ts`).
- Not computed: Relief Act Order Art. 1(1)(iii) and (iv) (the prefecture decides), Support Act Order Art. 1(iv) to (vi) (they need neighbouring municipalities), and the amount the cabinet order sets under Art. 3(4) of the Support Act (the 3,000,000-yen cap still bounds it).

From the ward and household to each donor's amount (`evaluateEligibility`, `src/relief/engine.ts`).

```mermaid
flowchart TD
  H["Household and ward (certificate class, rebuild plan, household size, the ward's damage tally)"] --> R{"The resident ID hash is in the municipal register"}
  R -->|no| X1["Not eligible: no donor pays"]
  R -->|yes| G{"The ward meets one of the Support Act grounds (supportActGround, ground 1 to 3)"}
  G -->|"none"| X2["Not eligible: no donor pays"]
  G -->|met| Y["supportYen: the class and rebuild plan fix the addition, one-person households get 3/4"]
  Y --> C{"The ward and class are in the donor's published area and classes (coversZone, conditions.damage)"}
  C -->|no| X3
  C -->|yes| D{"The donor's rule"}
  D -->|"state_half (state)"| A1["Half of the Article 3 amount (stateShare)"]
  D -->|"fund_half (prefectures' fund)"| A2["The other half"]
  D -->|"non_statutory (international relief fund)"| A3["Published criteria: 300,000 yen half-destroyed, 100,000 yen semi-half-destroyed, otherwise 0; 100% to 200% by the ward's AI severity tier, at most 500,000 yen (tieredYen)"]
  A1 --> P{"Yen above 0"}
  A2 --> P
  A3 --> P
  P -->|no| X3["This donor does not pay (the reason is recorded)"]
  P -->|yes| CAP["Cut to what is left under the household cap (householdCapYen)"]
  CAP --> U["toRlusd: divide by 158 yen per RLUSD (YEN_PER_RLUSD), round to the cent"]
  U --> K["The escrow locks: on testnet 1/10000 (TESTNET_RLUSD_SCALE). The screen and the calculation are not scaled down"]
```

Residents' reports never decide which wards are covered or what the statute layers pay. They enter only the AI ward score (the count when the oracle ran) and, through its tier, the international fund's amount. `reports` in `GET /api/relief-ledger` gives the count per ward: located board posts of the last 30 days within about 5 km, counted once per account and only from accounts holding an accepted, unexpired `ECO_JUMIN` that names that ward (`src/relief/residentReports.ts`). Someone who reports being safe may still have lost their home, so the amount follows the certificate class.

Escrow memo: `{ act, damage, donor, event, person, plan, use, yen, zone }` (`act` is the Support Act Order item); release memo: `{ credential, event }`. Only the repeat-disaster top-up adds `topup` (the original disaster). Grants made after the AI attestation carry `orc` (its SHA-256), and the international fund's grant also carries the amount rule's version `rule` (`intl-tier/1`) and the ward's tier `sev` ([oracle.md](oracle.md#on-the-ledger-and-how-it-is-verified)). `person` is a keyed hash of the resident ID (`residentRefs` in `src/relief/ledger.ts`); older grants carry the unkeyed `govHash` instead. `verify.ts` recomputes the amount, condition, `CancelAfter` and memo from the statutes (for a top-up, from the two credentials on the ledger) and requires every memo field except the display text `use` to match exactly. It holds no key, so it checks only that `person` is 32 hex digits, and recomputes `govHash`.

### Repeat-disaster top-up

A top-up on top of the statutory aid that the international relief fund pays to a household hit by a later event in the same area (an aftershock, `AFTERSHOCK_SCENARIO`). The amount is `REPEAT_TOPUP_YEN`, 100,000 yen, once per household per aftershock.

- **When it is paid**: the household qualifies for the original disaster, and it holds on the ledger, issued by this issuer, accepted and not expired, both the original disaster's `ECO_RISAI_<event>` and the aftershock's `ECO_RISAI_<aftershock event>`. Both are read from the ledger (`evaluateTopUp` in `src/relief/engine.ts`, `heldEvents` in `src/relief/ledger.ts`).
- **What the ledger enforces**: one credential per subject, issuer and type while it exists (a second `CredentialCreate` is refused as `tecDUPLICATE`). The holder or the issuer can delete it at any time with `CredentialDelete`, and anyone can once it has expired. Because deleting and recreating gives the same credential again, a double payout is stopped by the app, not the ledger: it counts open grants (`hasOpenGrant`) and claimed grants (`hasClaimedGrant`) from the ledger by resident ID hash and refuses (`src/relief/ledger.ts`). The top-up escrow's destination is fixed to the household at creation, and anyone holding the claim code can send `EscrowFinish` (for older households the account's DepositAuth limits it to the household itself and holders of `ECO_DAIRI`). After `CancelAfter` anyone can return it to the donor with `EscrowCancel`.
- **What the app decides**: whether a household holding both credentials is paid, and how much. The ledger does not enforce this. `verify.ts` reads both credentials from the ledger and reports the result on the line "both eligibility credentials on the ledger".
- **Staff steps** (`/relief`, steps 3 and 4): issue the aftershock's credential (`aftershock`), then create the top-up escrow (`topup`). Only staff do either, and the household must already hold the original disaster's credential.
- **Rehearsal**: `tools/demo/repeat-disaster.ts <household ID> [--duplicate]` sends, on testnet, the aftershock credential, the top-up escrow and the refused second credential, in that order.

```mermaid
sequenceDiagram
  actor S as Staff
  participant V as Server (POST /api/relief-ledger)
  participant D as D1 (reserveResident)
  participant H as Household (the server's demo key)
  participant P as International relief fund (donor)
  participant L as XRPL ledger
  S->>V: aftershock (the household qualifies for the original disaster)
  V->>L: CredentialCreate ECO_RISAI for the aftershock's event (second signature awaited if the issuer has 2-of-3)
  H->>L: CredentialAccept
  S->>V: topup
  V->>D: Reserve the resident ID hash (409 already_open if taken)
  V->>L: Read the household's credentials (heldEvents) and the three donors' histories
  alt Both the original disaster's and the aftershock's credentials are issued, accepted and unexpired
    V->>L: Check that no top-up for this aftershock is already open or claimed (earlier)
    V->>V: Check the international relief fund's remaining budget covers the amount
    P->>L: EscrowCreate RLUSD worth 100,000 yen (destination the household, Memo relief with topup and the aftershock's event)
    V-->>S: Return the claim code
  else Either is missing
    V-->>S: 409 both_credentials_required (reservation released)
  end
```

## 2-of-3 multisig for the issuer

The mock municipal account (`RELIEF_ISSUER`, the issuer of `ECO_RISAI_<event>` and `ECO_DAIRI`) uses a 2-of-3 XRPL SignerList. This means one key alone cannot decide who is "eligible." The testnet issuer has had it applied since 2026-12-06 and its master key is off (SignerListSet `D4B8CF53…`, AccountSet `F3274099…`). Credentials issued with one key before then (hh-tanaka's and hh-nguyen's `ECO_RISAI_JMA-2026-TOKYO-BAY-M71-D2` among them) remain on the ledger. Setup is done once with `tools/demo/relief-accounts.ts --multisig --apply` ([demo/data.md](demo/data.md#make-the-issuer-2-of-3-once-only)). An account it has not been run on issues with a single key.

- **Target accounts**: only the issuer. Donors' `EscrowCreate` could take the same form, but for now it stays with a single key (the same `src/relief/cosign.ts` can be used when expanding).
- **Three signers** (`COSIGNERS`, `src/demo/keys.ts`): the xrpeco server (`cosign-server`), the oracle signer (`cosign-oracle`), and an independent reviewer (`cosign-reviewer`). Each has weight 1, and `SignerQuorum` is 2. In production, each holds its own key on its own device. **In the testnet demo, all three are derived from `RELIEF_DEMO_SEED`, so the server holds all three.** Separate use is only a procedural matter; one person holding all keys does not change. Signer accounts do not need to be on the ledger (no funds needed).
- **Master key**: after the SignerList is verified, it is disabled with `asfDisableMaster`. No RegularKey is set (the setup tool refuses if one exists). After this, every transaction from the issuer needs signatures from two people.
- **Why not replace with delegation (XLS-75)**: `DelegateSet` and `SignerListSet` cannot be delegated, and delegation only hands permission to one key, which is not two people agreeing.
- **How signatures are collected**:
  1. Staff member A presses "1. Issue credential." The server creates `CredentialCreate`, fixes `Fee` (base fee × (1 + 2)), `Sequence`, and `LastLedgerSequence` (at least 15 minutes ahead), sets `SigningPubKey` to empty, and creates the first `Signers` entry with the `cosign-server` key (`signForMultisig`, `src/xrpl/keys.ts`). It is not sent; it is stored in D1 `relief_cosign` (the tx JSON, the list of signatures, the hash `txHash` being signed, a 15-minute expiry, and the requesting staff member).
  2. The list appears under "Waiting for second signature" on `/relief` (staff only, `GET /api/relief-cosign`). The requester cannot approve their own request.
  3. Staff member B approves (`POST /api/relief-cosign`), and the `cosign-reviewer` key creates the second entry. A `Signer` signed on another device may be passed in the body instead; in that case the signer must be on the SignerList and the signature must be valid for that tx.
  4. When two signatures are present, `Signers` are sorted by account ID ascending into one blob (`combineSigners`, `src/xrpl/multisig.ts`), and sent to the ledger. After verification, the household's `CredentialAccept` and the proxy steps for elderly households are sent in sequence. If the proxy's `ECO_DAIRI` does not yet exist, it also goes through second-signature waiting.
  - A second signature from the same signer, a key not on the SignerList, a signature for a different tx, an expired request, and an already-sent request are all refused. Only one issuer request may be pending at a time (all of them use the account's next `Sequence`).
- **Items with a single key**: receiving (`EscrowFinish`), offline receipt (Tickets in the QR are signed by the proxy's single key, so cannot be multisig), `EscrowCancel` after expiry (can be sent by anyone), donors' `EscrowCreate`, and deleting finished `ECO_DAIRI` (anyone can delete after expiry, so a keeper sends it).
- **Items needing two signatures**: all issuer transactions. Issuing `ECO_RISAI_<event>` and `ECO_DAIRI`, deleting credentials to re-record the demo (`--reset-credentials` signs for both people with the testnet demo keys), and removing the SignerList ([demo/data.md](demo/data.md#make-the-issuer-2-of-3-once-only)).

### Operating risks

| Risk                                                             | What happens                                                                                   | Mitigation                                                                                                                                                                                 |
| ---------------------------------------------------------------- | ---------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Replacing `RELIEF_DEMO_SEED` after applying                      | Nobody can derive the signer keys and the master key is off, so the issuer can never act again | Roll back with `--multisig --rollback --apply` first. `--status` warns while it is applied, and fails when the seed in hand derives signers that are not on the SignerList (`issuerCheck`) |
| The server holds all three keys                                  | Two people approve, but one party holds every key                                              | The `/relief` approval card says so. To separate them, the reviewer and the oracle hold their own keys and `COSIGNERS` comes from configuration (not built)                                |
| Another issuer transaction, or a fee rise, while a request waits | The signed transaction is refused with `tefPAST_SEQ` or a `tel…` code                          | The approval API closes the request and answers `cosign_stale`; the page says to issue again. Do not run `--reset-credentials` while a request waits                                       |
| Both staff accounts belong to one person                         | The app cannot tell                                                                            | The approval card says to approve as a different person on your own device. Keep three or more staff and never share an account ([accounts.md](accounts.md#rules-for-staff-accounts))      |

`tools/demo/multisig-rehearsal.ts` checks the ledger rules on a throwaway account ([testing.md](testing.md#checks-when-applying-testnet-owner)).

## Server entry points

- The API list and its inputs and outputs are at `GET /api/openapi.json` (OpenAPI 3.1). Input schemas are generated from the schemas each route uses for validation, so the spec and validation do not diverge. Transformations and custom checks do not appear in the spec, but they do run in the routes.
- Signed writes (anpi, proxy anpi, posts) do not require login. They accept only when the address in the text matches the signature. All reads are public.

Middleware runs in this order from the outside in.

1. Void context / request
2. Void auth (queries D1 only when a session cookie is present. Void places this before user middleware, so it cannot be changed)
3. `00.canonical-host`: 308-redirects any non-canonical host (such as `workers.dev`) to `xrp.eco`
4. `00.request-id`: sets `x-request-id` (`cf-ray`, or a UUID if absent)
5. `00.secure-headers`: sets CSP and other headers. Also applied to 429 / 413 / 500 returned from inside
6. `01.build-files`: returns 404 for `/.vite/*`, so visitors cannot read the Vite manifest. The pages keep their CSS.
7. `01.shared`: builds shared data for the page (such as network)
8. `02.cors`: CORS `*` (GET / HEAD / OPTIONS) only on public discovery and metadata documents (`/.well-known/xrp-ledger.toml`, `/.well-known/did-configuration.json`, `/api/openapi.json`, `/llms.txt`, `/api/hanko-nft`, and the issuer DID / VC documents under `/did/*`)
9. `03.limits`: write rate limits, body size limit, and GET ETag. The route's validation reads the body, so limits apply before it
10. `03.turnstile`: verifies Turnstile on the anonymous routes that spend funds (now only `POST /api/faucet`). Runs after the rate limit
11. `04.fallback`: cleanup after a route answers. A missing path gets a single redirect stripping a trailing `/`; API 404 / 5xx become JSON with a `requestId`, and 401 returns `{ error: 'unauthorized' }` (pages in the browser stay as pages)
12. Route: input validation. Failure returns 400

Exceptions become a 500 response and pass through 4 and 5, so the ID and security headers are included. The limit values are in [security.md](security.md).

## Idempotency and clocks

- Writes are safe to resend: offline payments land only once for the same hash. Anpi is a single-statement upsert that overwrites only when `at` is at least the existing value. Posts get an id derived from the signed text. Donation boxes have unique `account`. The faucet pays each address only once, and writes the row before paying, so two requests cannot both pay.
- Clocks: anpi and posts allow up to 10 minutes ahead. Challenges have expiry. Escrow `CancelAfter` is compared with ledger time (Ripple epoch). If the device clock is badly off, anpi is rejected as "in the future."

## Uptime records

`/api/health` checks D1, KV, and R2 (3 seconds each) and the ledger (13 seconds). If the ledger cannot be read or has been stopped for more than 1 minute, it reports `down`. `crons/_health.ts` runs the same checks every 10 minutes and keeps 144 records (24 hours) in KV, which `/status` displays.

## Processing flows

Flows that do not submit ledger transactions (client-side signing, off-ledger APIs, scheduled crons, and read-only AI / MCP). Flows that end in a ledger transaction are in [transactions.md](transactions.md#transaction-flows) and are linked rather than repeated here.

### Passkey + PRF wallet creation and signing

```mermaid
sequenceDiagram
  actor U as User
  participant B as Browser (src/xrpl/wallet.ts)
  participant A as OS authenticator (WebAuthn PRF)
  participant S as localStorage (eco:wallet)
  alt Create from passkey (passkey)
    U->>B: Press Create
    B->>A: registerPasskey (biometric check with PRF evaluation)
    A-->>B: credentialId and PRF output (the browser derives the address and backup numbers)
    B->>S: Store only address, publicKey, and credentialId (never the private key)
  else Generate words or import backup (sealed)
    U->>B: Generate 12/24 words or enter existing backup
    B->>A: registerPasskey and get (PRF evaluation)
    A-->>B: PRF key material
    B->>B: Encrypt secret with PRF (sealSecret), then overwrite the raw key and PRF bytes with 0
    B->>S: Store encrypted sealed blob and metadata
  end
  Note over U,B: On every signature (withWallet, works offline with no network)
  U->>B: Request transaction or message signature
  B->>A: credentials.get (userVerification required, PRF evaluation)
  A-->>B: PRF output
  B->>B: Derive or decrypt key -> sign once -> overwrite the key and PRF bytes with 0 (copies the JS engine made are not erased)
```

Code: `src/xrpl/wallet.ts`, `src/xrpl/secretSeal.ts`, `src/xrpl/keys.ts`.

### Safety report signing, QR relay, and deletion

```mermaid
sequenceDiagram
  actor P as Reporter (can be offline)
  participant R as Relayer (with signal)
  participant S as Server (/api/anpi, /api/proxy-anpi)
  participant DB as D1 / KV
  P->>P: Sign xrp.eco/anpi/v1 (status, timestamp, note) with passkey wallet -> {m, s, k}
  alt Offline relay via QR
    P-->>R: Show QR code
    R->>R: Verify signature and timestamp in browser, queue in outbox
    R->>S: When signal returns, POST /api/anpi
  else Direct submission
    P->>S: POST /api/anpi (or POST /api/proxy-anpi for proxy reports)
  end
  S->>S: Verify signature, address match, timestamp (up to 10 min ahead), and deletion tombstones
  alt Clock too far ahead
    S-->>R: 425 clock ahead (device keeps and retries)
  else Already deleted or older than stored
    S-->>R: 400 (stale copies and deleted reports are rejected)
  else Valid
    S->>DB: Upsert latest row in anpi (proxy reports stored in KV for 90 days)
    S-->>R: 200 ok
  end
  opt Author deletes (requires signal)
    P->>S: DELETE /api/anpi (signed xrp.eco/delete/v1)
    S->>DB: Delete row and store salted-hash tombstone in deletion table
  end
```

Code: `src/xrpl/anpi.ts`, `src/proxy/anpi.ts`, `src/social/deletion.ts`, `src/social/tombstone.ts`, `routes/api/anpi.ts`, `routes/api/proxy-anpi.ts`.

### Board posts, misinformation reports, staff review, and author page

```mermaid
sequenceDiagram
  actor U as Author / Reader
  actor M as Staff (staff / admin)
  participant S as Server (/api/posts, post-reports, post-authors)
  participant DB as D1 / R2
  participant L as XRPL ledger
  U->>S: POST /api/posts (signed xrp.eco/post/v2, optional photo)
  S->>S: Verify signature, timestamp, and photo SHA-256 (stored at R2 photos/<hash>)
  S->>DB: Insert into post table (the list and /board/<id> both verify signatures in the browser via checkPost)
  opt Report suspected misinformation
    U->>S: POST /api/post-reports (signed xrp.eco/report/v1)
    S->>L: readAccount check that reporter has a funded ledger account (403 if unfunded)
    S->>DB: Insert one (postId, reporter) row in post_report (3+ raises trust level to caution)
  end
  opt Staff review
    M->>S: GET /api/post-reports (unreviewed queue) -> PUT (confirmed / dismissed)
    S->>DB: Save verdict in post_review (post itself is never removed)
  end
  opt Author page visibility toggle
    U->>S: POST /api/post-authors (signed xrp.eco/author/v1 public / private)
    S->>DB: Update public_author if newer than stored (controls /board/author/<address>)
  end
```

Code: `src/social/post.ts`, `src/social/report.ts`, `src/social/author.ts`, `routes/api/posts.ts`, `routes/api/post-reports.ts`, `routes/api/post-authors.ts`, `pages/board/[id].tsx`, `pages/board/author/[address].tsx`.

### Signed donation box actions

```mermaid
sequenceDiagram
  actor O as Organizer (logged in + box wallet)
  participant S as Server (/api/challenge, fate, /api/senbazuru)
  participant DB as D1
  participant L as XRPL ledger
  alt Open, post spending update, label payee, or drill release (campaign.create / postUpdate / labelPayee / drill)
    O->>S: GET /api/challenge for a one-time challenge
    O->>O: Sign action-scoped challenge with passkey (campaign.<action> <id>; postUpdate also includes the SHA-256 of the report's contents)
    O->>S: Send Better Auth session + signed wallet proof
    S->>S: Consume challenge and verify signature/owner (postUpdate also checks payout hashes on-ledger)
    S->>DB: Update D1 and notify live stream (drill sets releasedAt, reveals fulfillment and sends ECO_KAIHO; postUpdate pins the signed report to IPFS and records the CID)
  else Close box (campaign.close)
    O->>S: Request close with session
    S->>L: Check ledger that the balance above the reserve is under 1,000 drops, RLUSD = 0, open Escrows = 0 (closeRefusal)
    S->>DB: Set closedAt (page and index stay public, new gifts stop)
  else Request thank-you crane (POST /api/senbazuru)
    O->>S: Send signed proof for campaign.senbazuru <id>
    Note over S,L: Server re-verifies cited payout on-ledger and proceeds to verifier CredentialCreate and box CredentialAccept (tx/credentials.md "Thank-you crane")
  end
```

For the ledger transactions of thank-you crane issuance and acceptance, see [tx/credentials.md](tx/credentials.md#thank-you-crane-eco_senbazuru).

Code: `src/campaign/proofName.ts`, `src/campaign/close.ts`, `src/fate/walletProof.ts`, `src/fate/server.ts`, `routes/api/challenge.ts`, `routes/api/senbazuru.ts`.

### Scheduled jobs (crons)

Cloudflare Workers registers three triggers; jobs on the 5-minute grid are dispatched by `crons/periodic.ts` based on the UTC minute and hour.

```mermaid
sequenceDiagram
  participant T as Cron trigger
  participant W as Worker job
  participant E as External API / XRPL ledger
  participant DB as D1 / KV / Queue / DO
  par Every minute (* * * * *) crons/relief.ts
    T->>W: Inspect relief Escrows > 60 s past CancelAfter (testnet, KEEPER_GRACE_SECONDS)
    W->>E: Submit EscrowCancel when due (tx/escrow.md "returning expired payouts")
    W->>E: Only in a minute that returned nothing: record the damage oracle's attestation once (pinned to IPFS when recorded and hourly at :30). In a minute that did not call the model, mint or modify receipt NFTs
  and Every 2 minutes (*/2 * * * *) crons/ledger.ts
    T->>W: indexAll (quiet boxes checked every 10 min)
    W->>E: Read account_info / account_tx for box accounts
    W->>DB: Update ledger_flow, rlusd_flow, campaign_ledger + fate live notify
  and 5-minute grid (*/5 * * * *) crons/periodic.ts
    T->>W: Every 5 min _news.ts: fetch 4 JMA feeds and the FDMA RSS -> store D1, notify DO, queue Web Push for severity 3
    T->>W: Every 10 min _quake.ts: check P2PQuake >= intensity 6-lower, release Sonae boxes in D1, and issue ECO_KAIHO to released boxes without one (up to 8 a run)
    T->>W: Every 10 min _health.ts: probe D1/KV/R2/ledger and keep 144 snapshots (24h) in KV
    T->>W: Hourly :30 _reports.ts: pin spending reports not yet on IPFS again from their signatures in D1
    T->>W: Hourly :05 _verifier.ts: sync verifier Domain and DID URI, delete stale unaccepted credentials (ECO_KAIHO is kept; tx/credentials.md "Verifier credential sweep")
    T->>W: Hourly :00 _turn.ts: fetch monthly TURN egress from Cloudflare Analytics into KV
    T->>W: Daily 00:00 UTC _reminder.ts: enqueue monthly give reminders for today's subscribers
    T->>W: Daily 01:00 UTC _residence.ts: CredentialDelete revoked ECO_JUMIN certs (tx/credentials.md "Issuing and accepting credentials")
    T->>W: Daily 02:00 UTC verificationPurge: purge expired Better Auth verification rows from D1
  end
```

For details on the crons that submit ledger transactions (`relief.ts`, `ECO_KAIHO` in `_quake.ts`, `_verifier.ts`, `_residence.ts`), see [tx/escrow.md](tx/escrow.md#disaster-relief-returning-expired-payouts), [Verifier credential sweep and Domain sync](tx/credentials.md#verifier-credential-sweep-and-domain-sync-cron), and [Issuing and accepting credentials](tx/credentials.md#issuing-and-accepting-credentials-residence-shop-recipient).

Code: `crons/relief.ts`, `crons/ledger.ts`, `crons/periodic.ts`, `crons/_news.ts`, `crons/_quake.ts`, `crons/_health.ts`, `crons/_reports.ts`, `crons/_verifier.ts`, `crons/_turn.ts`, `crons/_reminder.ts`, `crons/_residence.ts`, `src/user/verificationPurge.ts`.

### Agent and MCP read path

```mermaid
sequenceDiagram
  actor U as User / External MCP client
  participant A as /api/agent (SSE)
  participant M as /mcp (JSON-RPC)
  participant T as Read-only tools (src/agent/tools.ts)
  participant L as LLM (OpenRouter / Workers AI)
  participant D as D1 / XRPL ledger / Public sources
  alt Web chat (/api/agent)
    U->>A: Send question and page context
    A->>A: checkPromptSafety (input guard)
    loop Up to 3 rounds, 6 calls total, 40 s budget
      A->>L: Request next tool calls with tool specs
      L-->>A: tool_calls
      A->>T: runTool (chatTools only)
      T->>D: Read D1, ledger, shelters, alerts (no writes, no signing)
      D-->>T: Raw data
      T-->>A: Sanitize via untrustedData inside randomized <data-xxxx> fence
    end
    A->>L: Stream final answer with no tools attached
    A->>A: guardAnswer redacts addresses absent from tool results before SSE output
  else External MCP (/mcp)
    U->>M: JSON-RPC (initialize / tools/list / tools/call)
    M->>T: runTool (mcpTools + 3 xrp-dev read tools, all readOnlyHint)
    T->>D: Execute read (batch_query / run_code count as one request)
    M-->>U: JSON text + structuredContent
  end
  Note over U,T: prepare_donation returns an unsigned Payment JSON only, signing and submission happen via the user's passkey (tx/payments.md "Payment")
```

For signing and submitting a prepared donation, see [tx/payments.md](tx/payments.md#payment-donation).

Code: `routes/api/agent.ts`, `routes/mcp.ts`, `src/agent/tools.ts`, `src/agent/guardrails.ts`.
