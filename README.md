# xrpeco

[![CI](https://github.com/xrpeco/xrpeco/actions/workflows/ci.yml/badge.svg)](https://github.com/xrpeco/xrpeco/actions/workflows/ci.yml)

日本語: [README-ja.md](README-ja.md)

**Safe to give. Open to verify. Direct to reach.**

xrpeco is a web app for disaster relief on the XRP Ledger: donation boxes whose every balance, gift and payout anyone can check on the ledger, and payments and safety reports that people can sign without a mobile signal and hand over as a QR code. Keys stay on each user's device (passkeys) and the server never holds users' money. It runs on XRPL testnet.

**Why the XRP Ledger:** an RLUSD escrow with a deadline (XLS-85 `TokenEscrow` with `CancelAfter`) lets the ledger itself, not our server, stop the payout at the deadline and send what nobody claimed only back to the donor who locked it. The return is an `EscrowCancel` that anyone may submit after the deadline (the app's cron sends it when no visitor has). A bank transfer or a database can only promise this.

- **Production:** <https://xrp.eco> ([API reference](https://xrp.eco/api/docs))
- **Video:** [English](docs/media/demo.en.mp4) / [日本語](docs/media/demo.ja.mp4), in this repository
- **Slides:** <https://slide.xrp.eco> ([日本語](https://slide.xrp.eco/ja/), PDF: [en](https://slide.xrp.eco/pitch.pdf) / [ja](https://slide.xrp.eco/pitch-ja.pdf))
- **Try it:** <https://xrp.eco/join> walks through a gift and a return in four steps on testnet, with no sign-up. [Run it yourself](#run-it-yourself) in three ways, none needs an account.
- **Evidence:** [every transaction flow on video](#every-transaction-flow-on-video), 22 clips, each linking the transactions it sent; the signed ledger audit at [/status](https://xrp.eco/status) ([report](public/audit/report.json), rebuilt with `vpx tools/audit.ts`).

<img src="public/screenshot-wide.png" alt="xrpeco home screen in Japanese: the promise that relief and gifts can be checked on the public ledger, and the donation boxes filtered to Kumamoto" width="720">

## For the jury

XRPL Hackathon at Blockchain Kaigi 2026, Track 1 (urban earthquake), on XRPL testnet.

1. **Demo video:** [docs/media/demo.en.mp4](docs/media/demo.en.mp4) (English) or [docs/media/demo.ja.mp4](docs/media/demo.ja.mp4) (Japanese). It shows the four layers and one real return of an expired escrow (`EscrowCancel`).
2. **One sentence:** [hackathon.md §1](docs/en/hackathon.md#1-one-sentence-xrpl-primitive-explanation-core-of-the-judging); the same point is under **Why the XRP Ledger** above.
3. **Run it:** after cloning, `docker compose up --wait`, then open <http://localhost:5173/join> ([With Docker](#with-docker)). Without Docker: `vp install && vp run dev:setup && vp run dev` ([From source](#from-source)). Neither needs an account or a key; `/relief` is read-only unless `RELIEF_DEMO_SEED` is set.
4. **Assumptions:** [hackathon.md §3](docs/en/hackathon.md#3-assumptions).
5. **Threat model:** [hackathon.md §4](docs/en/hackathon.md#4-threat-model-and-countermeasures), and [Trust and limits](#trust-and-limits) below.
6. **What a real deployment needs:** [work before mainnet](docs/en/problems.md#work-before-mainnet), [moving `/relief` from demo to production](docs/en/design-upgrades.md#4-promoting-relief-from-demo-only-to-production), and [open legal questions](docs/en/problems.md#open-legal-questions).
7. **On-chain and off-chain, per layer** (full table: [hackathon.md B-1](docs/en/hackathon.md#b-1-the-four-layers); every feature: [on-chain](#implemented-on-chain-xrpl-testnet) and [off-chain](#implemented-off-chain)):

| Layer                     | The ledger enforces                                                                                                                                                                                 | The app enforces                                                                                                                                         |
| ------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Verified eligibility      | The XLS-70 credential is public; a second one for the same account and disaster fails (`tecDUPLICATE`)                                                                                              | Statute rules, the mock resident-ID check, and the credential check before `EscrowCreate`                                                                |
| Programmable disbursement | Each RLUSD escrow's condition, deadline and destination; for an elderly or low-signal household, a proxy without `ECO_DAIRI` gets `tecNO_PERMISSION` (other households: anyone with the claim code) | The amount (Verify recomputes it)                                                                                                                        |
| Layered donor flows       | One escrow per donor, from the donor's own account, with its own deadline and memo                                                                                                                  | Each donor's conditions (area, damage classes, household ceiling); the international fund's amount by the AI severity tier ([oracle](docs/en/oracle.md)) |
| Expiry and reversion      | No payout after `CancelAfter`; anyone may send `EscrowCancel`, and the money goes back to the donor who locked it                                                                                   | Nothing; a cron sends `EscrowCancel` when nobody else has                                                                                                |

8. **Agentic & pay-per-query readiness:** read-only `/mcp` exposes 23 tools (including `prepare_donation`, `simulate_tx`, `run_code`, and XRPL docs lookup via `mcp.xrpledger.ai`) without holding user keys; `/api/call/ice` supports both `x402` (in-process `ledgerFacilitator`) and `MPP` (`xrpl` charge backed by D1 CAS), while Payment Channel session verification and the SQLite Durable Object (`PaymentChannelSession`) are implemented and unit-tested separately; the damage oracle's `UNAVAILABLE_SOURCES` slot is ready for signed hyper-local weather feeds (paid per query on XRPL).

## Why

After an earthquake, two things break. Donors cannot see where their money went, and the people who need help often have no mobile signal. Balances and totals come from the XRP Ledger; lists use an index the app rebuilds from it.

The three pillars of the slogan are explained in [ROADMAP.md](ROADMAP.md#slogan).

### Wallet, offline payments and vouchers

- **Passkey wallet (`/wallet`).** The browser makes the wallet with the device's fingerprint or face check: nothing to install, no account to register. The key is derived from the passkey (WebAuthn PRF) each time something is signed and stays in memory only for that signature. The device keeps the key only sealed under that passkey, never the raw key, and it is never sent. Every signature asks for the passkey again, so nothing is signed without that check. The key is in the page's memory while it signs, so the wallet is as trustworthy as the code this site serves, and a lost device is recovered only from the backup words shown when the wallet is made.
- **Offline payments (`/pay`, `/receive`).** While online, the payer reserves XRPL Tickets. With no signal, the wallet signs a payment against one Ticket and shows it as a QR code; the payee checks the signature, the destination and the amount on the spot, and whichever device gets a signal first sends it to the ledger. A Ticket works once, and one QR is capped at 20 XRP (or 100 RLUSD / 100,000 MPT), so the most a payee can lose to a payer who signed the same Ticket twice is that cap. Larger amounts use a Payment Channel, which cannot be double-spent as long as the shop redeems before the channel closes (conditions: [payment channel](docs/en/tx/payments.md#payment-channel)).
- **Vouchers (MPT, `/vouchers`).** Dedicated voucher issuer accounts (separated from donation boxes and funded via `voucher-fund` memos) issue MPT vouchers on the ledger and hand them to credentialed recipients (`ECO_UKETORI`). Shops (`ECO_SHOP`) hand vouchers back and receive their face value in XRP in one atomic Batch. The issuer can lock, then claw back, expired or misused vouchers (MPT issuer clawback). Each voucher records its expiry date in XLS-89 metadata, which the ledger does not enforce. For current issuances, who may hold a voucher is enforced on the ledger: the issuance requires authorization (`tfMPTRequireAuth`), and the issuer authorizes only accounts holding its accepted `ECO_UKETORI` or `ECO_SHOP`. Older issuances without it (`Flags` 0x62) are checked by the app only ([docs/en/security.md](docs/en/security.md), [docs/en/tx/tokens.md](docs/en/tx/tokens.md)).

## What you can do

**If you give**

- Open a [glass donation box](https://xrp.eco) (`/`, `/c/<id>`): live balance, every transaction, spending reports, and a printable receipt for each gift (`/tx/<hash>`, not a tax receipt). The transactions download as a ledger CSV, or in yen as a freee statement CSV ([docs/en/architecture.md](docs/en/architecture.md#index-and-browser-comparison)).
- Give to up to 8 boxes with one passkey confirmation, all or nothing (`/give`), and say what the gift is for (general, relief money for victims, or support for the groups helping).
- Give from any asset you hold (XRP, official RLUSD, or any token in your wallet); the box receives XRP or official RLUSD. When paying in a different asset, the ledger's own DEX and AMM pools convert atomically (`ripple_path_find` + `Paths` + `SendMax` capped at +1% before signing; if the rate moves past that, nothing is sent). Only Ripple's official RLUSD issuer for the network counts as RLUSD.
- Pledge ahead of a disaster (`/c/<id>`): the money sits in an escrow, is released if an earthquake of JMA seismic intensity lower 6 or higher hits the chosen prefecture, and can be taken back after a year.
- Back a gift with a sponsor's match (`/c/<id>` of a relief box): a sponsor locks the match in conditional escrows that only this box can receive. One donor's gifts that together reach a unit (a single gift, or up to 12 smaller ones) release one escrow. Unreleased units go back to the sponsor after the deadline.
- Keep a record: each gift of 1 XRP or more folds one paper crane into the box's thousand cranes (your own stand out), and each donation box in your stamp book (`/hanko`) can be minted and updated as a per-box Dynamic NFT without `tfTransferable` (it can only move between the donor and one other holder, never on to a third party) (`NFTokenMint` / `NFTokenModify`, XLS-46) reflecting its live ledger states (`arrived`, `held`, `released`, `returned`, `reported`). A box whose spending report cites a payout the ledger confirms can request (with its own wallet signature) an `ECO_SENBAZURU` thank-you credential from xrpeco's verifier and accept it with its passkey, which marks your stamp for that box as reported, and the box writes its own `ECO_KIGAN` credential on the ledger when its wish is fulfilled.
- Get a monthly reminder to give (Web Push). It only opens the basket; you sign every gift yourself.

**If you organize**

- Open a box (`/new`), publish signed spending reports, and link the box's account to your domain in both directions (`/.well-known/xrp-ledger.toml`).
- Issue vouchers (MPT) and credentials to survivors and member shops, and let staff or family send payments for you without sharing keys.
- Try the time-limited relief fund (`/relief`, a fixed scenario run by relief staff with the server's testnet keys): eligibility under the Disaster Relief Act and Support Act Cabinet Orders, RLUSD `TokenEscrow` payouts of the Support Act amount (half from the state, half from the prefectures' fund, plus aid the law does not cover, from one donor under its published criteria, for households the Act leaves out), and the return of unclaimed money to each donor after the deadline. A Verify button recomputes each payout from the statutes ([rules](docs/en/architecture.md#statute-based-payment-rules)).

**If you are in the affected area**

- Pay and receive with no signal (`/pay`, `/receive`): reserve Tickets while online, sign offline, and pass XRP, RLUSD or authorized MPT vouchers as a QR code (up to 20 XRP / 100 RLUSD / 100,000 MPT each), or open a Payment Channel for larger offline claims with no double spend as long as the shop redeems before the channel closes (conditions: [payment channel](docs/en/tx/payments.md#payment-channel)).
- Report that you are safe, or report for someone else (`/anpi`, `/proxy`), and read your contacts' reports (`/contacts`).
- Read official alerts, earthquake reports and shelter maps (`/news`, `/disaster`, `/map`), post to the signed board (`/board`), and call over peer-to-peer video or voice (`/call`).

**For everyone**

- Ask the AI chat about boxes, alerts, shelters or a transaction (`/agent`); on a receipt page it can explain that transaction (`explain_tx`). It prepares unsigned payments; you sign them.
- Use the same tools from your own agent over MCP (`/mcp`) or the HTTP API (`/api/docs`, `/llms.txt`).
- Install it as a PWA. The tool pages open offline, in Japanese, English, Simplified Chinese, Korean and Vietnamese.

## How it uses the XRP Ledger

Every transaction xrpeco sends carries a `SourceTag` (`0x45434F`), and transactions with structured context carry one JSON memo (`xrp.eco/<kind>/v1`) so their meaning can be read from the ledger without the app's database.

| Need                         | XRPL feature                                                                                                                                                              |
| ---------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Gift with a purpose          | `Payment` with `DestinationTag`, `InvoiceID` and a `gift/v1` memo                                                                                                         |
| Give to many, all or nothing | `Batch`                                                                                                                                                                   |
| Pledge before a disaster     | `Escrow` with a condition and `CancelAfter`                                                                                                                               |
| Relief funds with an expiry  | RLUSD `TokenEscrow` (XLS-85), `EscrowCancel`, per-disaster `Credentials` (`ECO_RISAI_<event>`, `ECO_DAIRI`, XLS-70), and proof memos checked by Verify & `tools/audit.ts` |
| Pay without signal           | `Ticket`s and pre-signed payments                                                                                                                                         |
| Vouchers and proofs          | MPT (with expiry `Clawback`), `Credentials` (`ECO_SENBAZURU`, `ECO_KIGAN`), `DepositPreauth`                                                                              |
| Matching gifts               | Many small conditional `Escrow`s to one box, released with `EscrowFinish`                                                                                                 |
| Per-box hanko stamps         | Dynamic NFT (XLS-46, `tfMutable`) with `NFTokenModify` (one stamp per donation box, minted by the donor without `tfTransferable`)                                         |
| Send on someone's behalf     | `DelegateSet`                                                                                                                                                             |
| Organizer identity           | `DID`, `xrp-ledger.toml`                                                                                                                                                  |
| Check before signing         | `simulate`                                                                                                                                                                |

What each transaction means, field by field, is in [docs/en/transactions.md](docs/en/transactions.md).

The stamps borrow a name from the ledger's own past. The first XRP Ledger code called a node's identity its _hanko_ (判子, a Japanese seal): `class Hanko` wrapped the node's public key ([rippled `e9ae645e`](https://github.com/XRPLF/rippled/commit/e9ae645e3b94c6ebeec36e4f8f83aaf519ea7e12), 2011), and plain public keys replaced it in 2012 ([`af800ffe`](https://github.com/XRPLF/rippled/commit/af800ffe14d3e9c010d5974670ffa28150542b54)). Today's rippled has no hanko; in xrpeco it is the donor's own seal.

### Every transaction flow on video

Each clip was filmed with `tools/demo/tx-videos.ts` on the XRPL testnet, against a local copy of the app, and turned into this list by `tools/demo/tx-gifs.ts`; together the clips link 63 testnet transactions. A passkey wallet does the step in the app, the receiving side shows it arrive, and every transaction ends on its page in the testnet explorer. Before that page is filmed, the script checks on the ledger that the transaction was validated with the result it expects. Open a flow to play its clip; the links under it open each transaction. The testnet can be reset, which would break those links; the clips stay.

<!-- tx-gifs:start -->

#### Giving

<details>
<summary><b>Faucet, then an XRP gift to a box</b>: <code>Payment</code> ×2 (50 s)</summary>

![Faucet, then an XRP gift to a box](docs/media/tx/donate-xrp.gif)

Transactions: [`Payment`](https://testnet.xrpl.org/transactions/B729628D21A4518E947201EA8C20E9C4B574002F2C0C3BD0AE7A38F60D580A1F), [`Payment`](https://testnet.xrpl.org/transactions/AD567D3A50219B586EC2F21745B5EEC4D123F004C9F13D0B4060E24CCEFDC797)

</details>

<details>
<summary><b>One basket gift to two boxes</b>: <code>Batch</code>, <code>Payment</code> ×2 (41 s)</summary>

![One basket gift to two boxes](docs/media/tx/give-batch.gif)

Transactions: [`Batch`](https://testnet.xrpl.org/transactions/E13F68D4FD6FA937E19220D94696252BB85E77987D4A9D0C5B0D970546F988C2), [`Payment`](https://testnet.xrpl.org/transactions/1CEC1C8A9CB3E40854D005572D0528DC986BAC753ECF975C8EC788B0D6BDA3D9), [`Payment`](https://testnet.xrpl.org/transactions/C3F64CD8ED08454A2C5C4FC7E7AFE3B812A348674292E056BC37EDC7A2DA8263)

</details>

<details>
<summary><b>Collect and update a stamp NFT</b>: <code>Payment</code>, <code>NFTokenMint</code>, <code>Payment</code>, <code>NFTokenModify</code> (89 s)</summary>

![Collect and update a stamp NFT](docs/media/tx/hanko.gif)

Transactions: [`Payment`](https://testnet.xrpl.org/transactions/B376EC5950DFB405962D0748F4C21FBC2552F2A48F4316428DD3191EBC966747), [`NFTokenMint`](https://testnet.xrpl.org/transactions/69B050B7DEAEA5536A4CDE4F61E7CC8695CE15DDDDF6345319B6F095C56913C9), [`Payment`](https://testnet.xrpl.org/transactions/C82C140B81ECDE506D7AB2CC362DF7A3007B0DF982672766A3E0F4030D05B6EE), [`NFTokenModify`](https://testnet.xrpl.org/transactions/BF9857EA22F06DC78B445DD3898B190FD1028D513CD4A79BCA60998EFC060B86)

</details>

#### Pledges and sponsors

<details>
<summary><b>Pledge to a SONAE box</b>: <code>EscrowCreate</code> (22 s)</summary>

![Pledge to a SONAE box](docs/media/tx/sonae-pledge.gif)

Transactions: [`EscrowCreate`](https://testnet.xrpl.org/transactions/5236440433F98EB0D1BF60711024F890AF4F05FA276AE64F922A974FCEA24748)

</details>

<details>
<summary><b>Release and collect a SONAE box (testnet drill)</b>: <code>Batch</code>, <code>EscrowFinish</code> ×2 (50 s)</summary>

![Release and collect a SONAE box (testnet drill)](docs/media/tx/sonae-release.gif)

Transactions: [`Batch`](https://testnet.xrpl.org/transactions/4AFAC7D4F142732154FD6E03B7E0EC5884736A5FD02671D79DD4310BB3B52D6A), [`EscrowFinish`](https://testnet.xrpl.org/transactions/63ABBF94E83CFE61F017117BB643CFD49CE2C0E5FAC60C551BEE561EE8DF06BA), [`EscrowFinish`](https://testnet.xrpl.org/transactions/D5DEF6A42C2A3585659B55BBD6F7EBC6544D3627D223D93FAA907F8B68C91454)

</details>

<details>
<summary><b>Matching gift: lock units, then release the oldest open one</b>: <code>Batch</code>, <code>EscrowCreate</code> ×2, <code>Payment</code>, <code>EscrowFinish</code> (59 s)</summary>

![Matching gift: lock units, then release the oldest open one](docs/media/tx/match.gif)

Transactions: [`Batch`](https://testnet.xrpl.org/transactions/F5866048CB80A6A5C6A50C6F9BB2B89F4E78A7D1A3E7555ED0222F57E5103C65), [`EscrowCreate`](https://testnet.xrpl.org/transactions/DCE7153D502B8958D8778700B4D408B314A753B89FDEE5239A0487F33C39ACA4), [`EscrowCreate`](https://testnet.xrpl.org/transactions/66297A391912DCC691E1686918E589BAEE85449ABD599A39DD0C3EBDB0745E0E), [`Payment`](https://testnet.xrpl.org/transactions/854D1E8FD493812BF15A1324369717A33DD40B70FDAE3F82D665D1003DB39CC8), [`EscrowFinish`](https://testnet.xrpl.org/transactions/9A773FB7584EE0D5AD7C82A69710432FBA8776AD0F5968B3B69B4D51DC695E58)

</details>

#### Box owner

<details>
<summary><b>Box domain and DID</b>: <code>AccountSet</code>, <code>DIDSet</code> (41 s)</summary>

![Box domain and DID](docs/media/tx/box-domain-did.gif)

Transactions: [`AccountSet`](https://testnet.xrpl.org/transactions/3FFF0E291CCB272C46FD4DB10B7AEA86290F1C9CD8272B79FEF77E838FEFD205), [`DIDSet`](https://testnet.xrpl.org/transactions/257B72A4FE696393A36CD2342E19776A797370492D04673BB0B3D0C659C20887)

</details>

<details>
<summary><b>Open RLUSD on a box</b>: <code>TrustSet</code> (37 s)</summary>

![Open RLUSD on a box](docs/media/tx/box-rlusd.gif)

Transactions: [`TrustSet`](https://testnet.xrpl.org/transactions/5E376ED7A1961379BE1E7FD365DCD329B10FD96B6F4D251823E9F53A995FE2AE)

</details>

<details>
<summary><b>Let staff pay from the box, then revoke</b>: <code>DelegateSet</code>, <code>Payment</code>, <code>DelegateSet</code> (70 s)</summary>

![Let staff pay from the box, then revoke](docs/media/tx/delegate.gif)

Transactions: [`DelegateSet`](https://testnet.xrpl.org/transactions/AD12F79BA20C7D79CB5FA6E13837BE881CF42E7022EB206B72B0B9CD0D91337D), [`Payment`](https://testnet.xrpl.org/transactions/4FC61A8312F1A50E8C6BA90BB65B7775A6B1D471763B89B8479D76C8FCE8A67F), [`DelegateSet`](https://testnet.xrpl.org/transactions/81FEA75107CEB85E8147FF1C26F3D757797326A7E763CA6922812F72219B9E75)

</details>

<details>
<summary><b>Payout, spending report, thank-you crane</b>: <code>Payment</code>, <code>CredentialCreate</code>, <code>CredentialAccept</code> (91 s)</summary>

![Payout, spending report, thank-you crane](docs/media/tx/payout-crane.gif)

Transactions: [`Payment`](https://testnet.xrpl.org/transactions/57401401D08465ADA8E132D51B3BD6A0F00054EB01E3D62B5A667379647BC0AD), [`CredentialCreate`](https://testnet.xrpl.org/transactions/F5678E73A052C66EE2917B918EE9A1B13697F8AA70D8903443E0BB65AEFF8D9E), [`CredentialAccept`](https://testnet.xrpl.org/transactions/B77A4E0D476630204B07B3461E7DE33E2BEDA98B4A8D97494326E3EE14810624)

</details>

#### Vouchers

<details>
<summary><b>Recipient and shop credentials</b>: <code>CredentialCreate</code> ×2, <code>CredentialAccept</code> ×2 (55 s)</summary>

![Recipient and shop credentials](docs/media/tx/voucher-credentials.gif)

Transactions: [`CredentialCreate`](https://testnet.xrpl.org/transactions/CCB93BA024AD9E3DE81F85E4BCC5B868A00B927EAB3752D58F96DC8CF4F6D7B0), [`CredentialCreate`](https://testnet.xrpl.org/transactions/F8D9A6963ACF4B702F1FC2DA9655734B2D187F4673CEDDB08DD9D28108F2A8B8), [`CredentialAccept`](https://testnet.xrpl.org/transactions/832730CF4B05BCAAA0513E746E0B7BDB7997649BCA0FB9D60EE957781E5D98DF), [`CredentialAccept`](https://testnet.xrpl.org/transactions/69CE742C80198499C7D5EDE75C5B6D9E55AED4D3FA7154BBF4ED22714A8FCE31)

</details>

<details>
<summary><b>MPT vouchers: issue with a face value, allow holders, hand out</b>: <code>Payment</code>, <code>MPTokenIssuanceCreate</code>, <code>MPTokenAuthorize</code> ×2, <code>Payment</code> (77 s)</summary>

![MPT vouchers: issue with a face value, allow holders, hand out](docs/media/tx/voucher-mpt.gif)

Transactions: [`Payment`](https://testnet.xrpl.org/transactions/0C8F6A4809B6E4E11873BFD75F26F53EB7CDA243A64E8DBB760F869E3D641FAA), [`MPTokenIssuanceCreate`](https://testnet.xrpl.org/transactions/F7B4CD3F2E8BDF451A86F73B7E5FE059DA3F4793EE775D425836AADEA4E80CA0), [`MPTokenAuthorize`](https://testnet.xrpl.org/transactions/D82F2F07A6CA8164B151928F68D585FA1E0A9E65EE98737FA9EE037D1554B85F), [`MPTokenAuthorize`](https://testnet.xrpl.org/transactions/A06E41014A19999B36F806FFF46C2E68F000E42B5F11B8F69AEF0B1B46D9DE89), [`Payment`](https://testnet.xrpl.org/transactions/91AA07584D42B09645E3CF8F3FD46ABF30F13C3C0FDA701B9073BF227496B4B8)

</details>

<details>
<summary><b>MPT vouchers: pay a shop, exchange for XRP in one Batch, claw back</b>: <code>Payment</code>, <code>Batch</code>, <code>Payment</code> ×2, <code>Clawback</code> (63 s)</summary>

![MPT vouchers: pay a shop, exchange for XRP in one Batch, claw back](docs/media/tx/voucher-redeem.gif)

Transactions: [`Payment`](https://testnet.xrpl.org/transactions/FB1CCB3E8FBB3561135B93FBE91CAA8447ED96364FA84ED18A80BBB8670CDDC1), [`Batch`](https://testnet.xrpl.org/transactions/FE659FD709A214469AD3C8CAC091250EAD41B5FDA69B872BF78FC7A0917E8282), [`Payment`](https://testnet.xrpl.org/transactions/3B6289584AD83EA0DE6D8B822B94AEFAAF91014354829EAFF3CEFDFE19E3E1ED), [`Payment`](https://testnet.xrpl.org/transactions/7E0547BA9B6EA188499F2031E3ADF0A3B624330B9335FAA967F021825F96918C), [`Clawback`](https://testnet.xrpl.org/transactions/D26A247D2D7F30A266547D7055A24E000A8652277FC1D54B16BBC125F4D6726C)

</details>

#### No signal

<details>
<summary><b>Pay with a Ticket, relayed by the shop</b>: <code>TicketCreate</code>, <code>Payment</code>, <code>AccountSet</code> (93 s)</summary>

![Pay with a Ticket, relayed by the shop](docs/media/tx/offline-pay.gif)

Transactions: [`TicketCreate`](https://testnet.xrpl.org/transactions/DC4D115061B74D9C764002D837EEF6B181D52C3898CCC10A3318AA6BD439C920), [`Payment`](https://testnet.xrpl.org/transactions/BA414D8F85F01113C71801A0A2B28EBCC66EA9668B1C712115191C7B4E6F3047), [`AccountSet`](https://testnet.xrpl.org/transactions/AC9678B56A34E9DAE3E0EC2CFE5999FE1DB94CC40B9CB252533F5926FCC0EC37)

</details>

<details>
<summary><b>Prepaid payment channel</b>: <code>PaymentChannelCreate</code>, <code>PaymentChannelClaim</code> ×2 (101 s)</summary>

![Prepaid payment channel](docs/media/tx/channel.gif)

Transactions: [`PaymentChannelCreate`](https://testnet.xrpl.org/transactions/835BCF9C6CD206C077F645E6688EB1184A702AB4CB0BA8E3A36E193466BC3830), [`PaymentChannelClaim`](https://testnet.xrpl.org/transactions/76B8054D5E20BCA5A3FFEC4A2C98D10082AB69A409FC48FAAEF33B8DC162434E), [`PaymentChannelClaim`](https://testnet.xrpl.org/transactions/D4D8B70FA0D7D7C8191F2806EA08ACFAC171D811A0C5DFE2DCE722FAEC9E77BB)

</details>

<details>
<summary><b>Paper voucher</b>: <code>EscrowCreate</code>, <code>EscrowFinish</code> (58 s)</summary>

![Paper voucher](docs/media/tx/proxy-voucher.gif)

Transactions: [`EscrowCreate`](https://testnet.xrpl.org/transactions/DCFF12506FE7EAF1884C3677FAFE4D58F3A15069B01B76C34D0D3680F078E48A), [`EscrowFinish`](https://testnet.xrpl.org/transactions/BC0C8A760A44DB62F6373FC2EA749C2AAAA13536674888D4B5BAFE9C2170CF92)

</details>

#### Disaster relief

<details>
<summary><b>Verify residence</b>: <code>CredentialDelete</code>, <code>CredentialCreate</code>, <code>CredentialAccept</code> (30 s)</summary>

![Verify residence](docs/media/tx/residence.gif)

Transactions: [`CredentialDelete`](https://testnet.xrpl.org/transactions/A1BEA3697BCC5ACBE6EFBC7DFAE4ABEC6FE2E77A5D9F74CE5DC5E60D02689D45), [`CredentialCreate`](https://testnet.xrpl.org/transactions/81138CCC3F19B19B5FA6ED39B0BB5FD3F0083C239593F8DE1AE5D331A8225354), [`CredentialAccept`](https://testnet.xrpl.org/transactions/6C6E1397AAF6802818C7875BFE6FEDA88D040C878822EC882EC6C242CDD3C88B)

</details>

<details>
<summary><b>Eligibility credential, 2 of 3 signatures</b>: <code>CredentialCreate</code>, <code>CredentialAccept</code> (35 s)</summary>

![Eligibility credential, 2 of 3 signatures](docs/media/tx/relief-credential.gif)

Transactions: [`CredentialCreate`](https://testnet.xrpl.org/transactions/C1BF596718ED77C1C6F7E3C82F27E194141E7B856AB8B6DF9602880DEEF5BC52), [`CredentialAccept`](https://testnet.xrpl.org/transactions/CB9DD9F62FA785659CCF03EC793467F984CB79F1C593C89F078EFB6CBE3F3F18)

</details>

<details>
<summary><b>Multi-layer RLUSD escrows</b>: <code>EscrowCreate</code> ×2 (26 s)</summary>

![Multi-layer RLUSD escrows](docs/media/tx/relief-escrow.gif)

Transactions: [`EscrowCreate`](https://testnet.xrpl.org/transactions/97366525AA6C0B5A5C540FCB315524A4290DD1245FC80A1BA7C310E6E7569E88), [`EscrowCreate`](https://testnet.xrpl.org/transactions/28476EFA6783F6CAF40E37A936624F981C10316CCB346ADA4A33B2F15006E9C5)

</details>

<details>
<summary><b>Refused claim, then the proxy claim</b>: <code>EscrowFinish</code> ×2 (31 s)</summary>

![Refused claim, then the proxy claim](docs/media/tx/relief-refusal-claim.gif)

Transactions: [`EscrowFinish`](https://testnet.xrpl.org/transactions/8B9E0D0DCE890C18F723B3A58E3A028D19351108B42FE5FE2CE5A4C5628923E4) (tecNO_PERMISSION), [`EscrowFinish`](https://testnet.xrpl.org/transactions/3BE4D1A9342DE8DF971D3C3AED3020EF68876B549E3FE28A013D2BFCEAB3D0CC)

</details>

<details>
<summary><b>An expired escrow goes back to its donor</b>: <code>EscrowCancel</code> (16 s)</summary>

![An expired escrow goes back to its donor](docs/media/tx/relief-return.gif)

Transactions: [`EscrowCancel`](https://testnet.xrpl.org/transactions/717179D4A3B82FE9B192DB7FA2AB520254BF5AE6B589C0ACBD37122889943F99)

</details>

<details>
<summary><b>Offline-signed claim with a Ticket</b>: <code>CredentialCreate</code>, <code>CredentialAccept</code>, <code>TicketCreate</code>, <code>EscrowFinish</code> (65 s) (the relay screen is missing from this take)</summary>

![Offline-signed claim with a Ticket](docs/media/tx/relief-offline-claim.gif)

Transactions: [`CredentialCreate`](https://testnet.xrpl.org/transactions/59BB5DD9190FCEE974948A44B643189042E31A97805F5A15AC5482E3E494B604), [`CredentialAccept`](https://testnet.xrpl.org/transactions/AA2B402953096B8FD84B7A4948AA6DC690A60322E28208CB87485B006536EAEB), [`TicketCreate`](https://testnet.xrpl.org/transactions/8CE1C5E7AF35CB98ABBDA72670DCA9955C017473DBF08C04A33F241A6FAC8F52), [`EscrowFinish`](https://testnet.xrpl.org/transactions/D9C75312260BAB7A2B8E9B9FEFC7CE1F1326D8F87C737B37A9FBBA0500A0F90F)

</details>
<!-- tx-gifs:end -->

Not filmed: the refund bonus (`CheckCreate`, `CheckCash`) needs a donor who pledged before a box's deadline, and no demo box has one; a gift to a listed organization (`/directory`) pays on mainnet only; a box's fulfilled-wish record (`ECO_KIGAN`) needs 1,000 gifts.

## Status & Roadmap

xrpeco is a testnet MVP: everything below runs on XRPL testnet, with 26 native transaction types (field specs in [docs/en/transactions.md](docs/en/transactions.md)). Each transaction flow is on video [above](#every-transaction-flow-on-video).

### Implemented on-chain (XRPL testnet)

- RLUSD `TokenEscrow` (XLS-85) with `PREIMAGE-SHA-256` conditions from the state, the prefectures' fund and an international relief fund, each locking its share from its own account with its own `CancelAfter` deadline.
- `EscrowCancel` after `CancelAfter`; `crons/relief.ts` returns unclaimed funds to the originating fund.
- Quake-triggered preparedness pledges (`crons/_quake.ts`): XRP or RLUSD escrows released when JMA seismic intensity 6-lower+ hits the chosen prefecture; the donor can reclaim after 1 year.
- Sponsor match escrows: up to 12 gift hashes per `match` memo; unreleased units return to the sponsor.
- Credentials (XLS-70): `ECO_RISAI_<event>`, `ECO_DAIRI`, `ECO_JUMIN`, `ECO_SENBAZURU`, `ECO_KIGAN`, `ECO_UKETORI`, `ECO_SHOP`, `ECO_KAIHO`.
- `asfDepositAuth` + `DepositPreauth` on elderly or low-signal households: unaccredited senders fail on-ledger with `tecNO_PERMISSION`; self-claims and `ECO_DAIRI` proxies are allowed. For other households anyone holding the claim code can send `EscrowFinish`, and the money still goes only to the household.
- `DIDSet` and `AccountSet` `Domain`, with `/.well-known/xrp-ledger.toml`, for organizer and box verification. Credential issuers hold DIDs (`assertionMethod`, `alsoKnownAs`, `LinkedDomains`) that resolve at `/did/<address>`, with one VC document per credential type.
- 2-of-3 multisig (`SignerListSet`, `asfDisableMaster`): applied to the testnet mock municipality issuer with its master key off (`tools/demo/relief-accounts.ts --multisig --apply`); all three demo signer keys derive from one seed, so the server holds them all.
- MPT vouchers on a dedicated issuer account separate from donation boxes (`/vouchers`): `ECO_UKETORI` / `ECO_SHOP`, holder allow-list (`tfMPTRequireAuth`), face value and cap, shop redemption in one `Batch`, expiry lock and `Clawback`, issuer-to-box link.
- Dynamic NFTs (`NFTokenMint` with `tfMutable`, `NFTokenModify`): per-box Hanko stamps (`/hanko`) updated on ledger state changes, each state pinned as an `ipfs://` URI.
- Relief grant receipts (`NFTokenMint` with `tfMutable`, `NFTokenModify`): the donor fund that locked a `/relief` grant mints a receipt NFT for it and keeps it, and rewrites its URI with the `EscrowFinish` or `EscrowCancel` hash once the grant is claimed or returned; all state comes from the ledger, readable at `/api/relief-receipts` ([details](docs/en/tx/escrow.md#disaster-relief-grant-receipts-dynamicnft)).
- `DelegateSet` keyless delegation (`/proxy`).
- `Batch` (up to 8 inner txs): `ALL_OR_NOTHING` multi-box giving (`/give`), match slots, and voucher redemption (shop + issuer `BatchSigners`); `INDEPENDENT` for returns of expired escrows, bonus checks, pledge releases, and voucher clawback.
- DEX/AMM giving via `ripple_path_find` + `SendMax`, with a 1% slippage cap and no partial payments.
- `CheckCreate` / `CheckCash` / `CheckCancel` for early-pledger bonus checks; `TrustSet`.
- Offline payments: `TicketCreate`; offline QR payments capped at 20 XRP / 100 RLUSD / 100,000 MPT, with the amount in the shop's QR; `PaymentChannel` claims for larger amounts (3-day `SettleDelay`, QR scan and close button, shop-relayed `PaymentChannelClaim`); unused Tickets voided with `AccountSet`.
- Every transaction carries `SourceTag` `0x45434F`, and transactions with structured context carry `xrp.eco/<kind>/v1` memos (≤ 1024 B); `simulate` runs before signing; `x402` payments at `/api/call/ice`.
- `tools/audit.ts` recomputes relief rules against ledger history and signs `public/audit/report.json`.

### Implemented off-chain

- Passkey wallet (`/wallet`, `/join`): WebAuthn PRF key derivation in the browser, Secret Numbers backup, offline-first PWA in 5 languages, Better Auth organizer accounts (sign-up email confirmation is built and off by default: [maintenance](docs/en/maintenance.md#sign-up-email-confirmation-disabled-by-default)).
- Disaster ops: `/anpi`, `/proxy`, `/contacts` (64-bit call rooms, PBKDF2 600,000-iteration AES-256-GCM backups), `/news` Web Push, `/map`, `/board` (signatures checked on the list, off-ledger posts), `/call`.
- AI chat (`/agent`), read-only MCP (`/mcp`, with `batch_query`, `describe_api` and `run_code` in a QuickJS-WASM sandbox), OpenAPI, `vp test`, 3 TLA+ models of the protocol design in `docs/charts/` (checked by hand with TLC; they do not check the app's code), `docker compose up`.
- `/relief` payment rules: a household ceiling from the Support Act (3,000,000 yen across every donor, 2,250,000 yen for one person), and per-donor conditions (area, damage classes, window, permitted use) shown on the Layer 3 card. The ledger enforces each grant's deadline, destination and return; the app enforces area, classes and the ceiling; Verify and `tools/audit.ts` recompute them ([rules](docs/en/architecture.md#statute-based-payment-rules)).
- AI damage oracle ([method, sources and tiers](docs/en/oracle.md)): Workers AI counts damage per report and code scores each ward (`ward-score/1`). The score gives a severity tier (0 below 25, 1 from 25, 2 from 50, 3 from 75; a ward is flagged at tier 1 or more). The tier sizes only the international fund's non-statutory grant: its flat amount × 100 / 125 / 150 / 200 % by tier, capped at 500,000 yen per household (memo `rule: "intl-tier/1"` and `sev`). Which wards qualify, and the state's and the prefectures' fund's grants, follow the statutes on the municipal tally only. The attestation (model, prompt, input and output hashes) is kept per event, with its hash in each grant memo (`orc`). Verify and `tools/audit.ts` report whether the grant's attestation is the published one and recomputes (PASS, DIVERGED or NOT_RECORDED); grants made before the tiers carry no `rule` and verify by the flat amount.
- Cloudflare Turnstile human check placed next to the sign-up and faucet buttons, renewed before it expires, saying why it failed and offering a retry.

### What comes next

[ROADMAP.md](ROADMAP.md) orders the rest in three phases, each with a gate to the next: publishing the repository (owner steps); everything the team can build alone, starting with a browser-only audit, a claim card for households without a phone and a separate key for each 2-of-3 signer; then a drill with a municipality or NPO, a legal and tax review, mainnet operation, and moving rule enforcement and the server's trust onto the ledger.

## Trust and limits

- **Testnet only.** The live demo and the Docker image use testnet. `XRPL_NETWORK=xrpl:mainnet` hides the faucet and every testnet-only feature, but payment-law and tax questions are open ([ROADMAP.md](ROADMAP.md)); do not collect real money yet. RLUSD escrow also depends on the issuer: it needs the `AllowTrustLineLocking` flag, which the testnet issuer has on and the mainnet issuer has off.
- **What you still trust.** The server holds the release key of a pledge, so a leaked key could release it early. In `/relief`, per-disaster `ECO_RISAI_<event>` lets the ledger reject a second credential for the same account (`tecDUPLICATE`), while the app still enforces resident-ID hash matching across different accounts and eligibility checks before `EscrowCreate` (the ledger does not tie credentials to `EscrowCreate`). The mock municipality that issues eligibility credentials is a 2-of-3 XRPL multisig on testnet (cosign-server, cosign-oracle, cosign-reviewer; applied with `tools/demo/relief-accounts.ts --multisig --apply`) with its master key off, so one staff member alone cannot make a household eligible, but on testnet all three signer keys still come from the one demo seed and the server adds the second signature itself when a second staff member approves. The ward damage tallies and household certificate classes in the demo use synthetic inputs, and anyone can re-verify grants and box totals from the ledger with `vpx tools/audit.ts` (`/status`) or try a live testnet flow from `/join`. An offline Ticket payment can be double-spent until it lands, so each QR is capped at 20 XRP, 100 RLUSD or 100,000 MPT. The full list is in [docs/en/security.md](docs/en/security.md#remaining-trust-and-risks).
- **The relief demo is run by the server.** Every account in `/relief` (the fund's donors, the households, the proxy, the issuer) is a testnet account derived from one server secret, and the server signs for all of them: a household there holds no key of its own, and resident IDs are mock strings in the source. A demo escrow expires after one to three minutes by default so that a demo shows the return; staff can choose each donor's full term of 7 to 30 days instead. The ledger does not send an expired escrow back by itself: someone has to send `EscrowCancel`. Here a keeper account does it from a cron that checks every minute and returns what has been expired for a minute (`KEEPER_GRACE_SECONDS`). Any XRPL account may send the same `EscrowCancel` sooner; the app's own button offers it 10 seconds after the deadline, because the ledger compares the deadline with the previous ledger's close time.
- **No wallet keys on the server.** A visitor's or an organizer's wallet key is derived from a passkey (WebAuthn PRF) and used in the browser only. The server holds three signing seeds of its own: the testnet faucet (`XRPL_FAUCET_SEED`), xrpeco's dedicated verifier account (`XRPL_VERIFIER_SEED` for `ECO_SENBAZURU` and `ECO_KAIHO` credentials), and the testnet relief demo seed (`RELIEF_DEMO_SEED`). It also holds the secrets for SONAE release answers and for matching (`MATCH_SECRET`).

## Run it yourself

No Cloudflare account, API key, wallet app or hand-written `.env` is needed. Everything runs on XRPL testnet. Docker and a run from source use the same port, so start one at a time.

| You have   | Do this                                        | Opens at                     |
| ---------- | ---------------------------------------------- | ---------------------------- |
| A browser  | Nothing                                        | <https://xrp.eco/join>       |
| Docker     | `docker compose up`                            | <http://localhost:5173/join> |
| A terminal | `vp install && vp run dev:setup && vp run dev` | <http://localhost:5173/join> |

### With Docker

```bash
git clone https://github.com/xrpeco/xrpeco.git && cd xrpeco
docker compose up --wait     # returns when the app can be opened: http://localhost:5173/join
docker compose logs -f       # or plain `docker compose up`, which stays attached and shows the log
```

Without Compose: `docker build -t xrpeco . && docker run -p 5173:5173 xrpeco`.

The image installs the dependencies and seeds the sample data while it builds. On an M-series Mac, with the two base images already downloaded, the build took about two and a half minutes and the app answered about 20 seconds after the container started; `docker ps` shows `healthy` from then on. The container uses about 2.2 GB of memory. The same image builds and runs as `linux/amd64` (built and walked through under emulation on that Mac: about two minutes to build, about one minute to healthy). On a slow or busy machine the first answer can take several minutes, because the first request compiles the app; `docker compose up --wait` allows ten minutes for it. Each container writes its own random secrets and its own testnet faucet account when it starts.

The log ends with a `xrpeco is ready` note that repeats where to start. Lines about `AI requires authentication`, `Sourcemap` and a file watcher error are expected with no Cloudflare login and can be ignored.

To change code without installing anything else, run `docker compose up --watch`: files you save are copied into the container and the page reloads.

### From source

```bash
curl -fsSL https://vite.plus | bash   # the `vp` CLI; it brings its own Node.js and Bun
git clone https://github.com/xrpeco/xrpeco.git && cd xrpeco
vp install         # dependencies
vp run dev:setup   # writes .env, generates code, downloads the illustrations (a failed one leaves its place empty), seeds the local database
vp run dev         # http://localhost:5173/join
```

On a machine with nothing but that installer, the three `vp` commands took 23, 10 and 15 seconds. `vp run dev:setup` fills `.env` by itself: random secrets, Cloudflare's always-pass Turnstile test keys, and new testnet faucet and verifier accounts for this checkout. `vp check` and `vp test` need no keys either. After a pull, run `vp install` and `vp run codegen` again. Commands and conventions are in [Working on the code](#working-on-the-code).

### What works with nothing configured

Checked on a fresh clone with no Cloudflare login, from source and in the container:

- `/join` walks through it in four steps: create a passkey wallet (`localhost` counts as a secure origin), press **Get test XRP**, give to a sample box and open the receipt, and return an expired escrow. The first test XRP waits ten to twenty-five seconds while the local faucet refills itself from the public testnet faucet and then pays; if the refill takes longer and the button answers "refilling", press it again. Until then `/status` reads `degraded` (`faucet_low`). Step 4 needs an expired escrow on testnet; without `RELIEF_DEMO_SEED`, local `/relief` is read-only, so if none is currently expired, try step 4 on [xrp.eco/relief#monitor](https://xrp.eco/relief#monitor). The same wallet is at `/wallet`.
- Sign in as a sample organizer: `organizer@xrp.eco` / `eco-organizer-dev` (development only; the full list is in [docs/en/demo/data.md](docs/en/demo/data.md)).
- `/relief` shows the real testnet grants, read-only.

Offline payments, safety reports, the board, the map, peer-to-peer calls, the API reference (`/api/docs`) and MCP (`/mcp`) read no key either.

The sample boxes start with no history, because every checkout gets new box accounts. `vp run demo:seed:ledger` sends sample gifts and pledges to them on testnet.

| To also get                                | Set                                                                                 | Without it                                 |
| ------------------------------------------ | ----------------------------------------------------------------------------------- | ------------------------------------------ |
| The `/relief` buttons (issue, lock, claim) | `RELIEF_DEMO_SEED` (held by the maintainers)                                        | Read-only; use the live site to press them |
| Full sentences from the AI chat            | A Cloudflare login and an AI Gateway that keeps an OpenRouter key (`AI_GATEWAY_ID`) | It answers with what its tools found       |
| Calls through strict NATs                  | `CF_REALTIME_TURN_KEY_ID` and its API token                                         | Direct peer-to-peer with public STUN       |
| Web Push, IPFS pinning, confirmation email | `VAPID_*`, `PINATA_JWT`, `EMAIL_FROM`                                               | The button or step is hidden               |

The maintainers' tools read four more from the environment. None is needed to run the app.

| To also do                                                                   | Set                   | Without it                                                                                                                  |
| ---------------------------------------------------------------------------- | --------------------- | --------------------------------------------------------------------------------------------------------------------------- |
| Send from the relief demo's accounts with `tools/demo/relief-accounts.ts`    | `RELIEF_DEMO_SEED`    | `--status` and `--dry-run` still read and plan; `--fund`, `--refill`, `--reset-credentials`, `--tickets`, `--multisig` stop |
| Top the relief donors up to 30 RLUSD each with `relief-accounts.ts --fund`   | `RLUSD_FAUCET_SEED`   | Claim RLUSD per donor at tryrlusd.com by hand                                                                               |
| Film the scenes that use the faucet on a deploy with Turnstile (`record.ts`) | `TURNSTILE_E2E_TOKEN` | The faucet stops at the challenge, so `offline-claim` and `voucher` cannot be filmed                                        |
| Sign every audit report with the same key (`tools/audit.ts`)                 | `AUDIT_SEED`          | The report is still written and signed, by a one-off key whose address is in `<out>.sig.json`                               |

Every variable and its default is in [env.example](env.example) and [docs/en/maintenance.md](docs/en/maintenance.md#configuration); `env.ts` is the source of truth. With Docker, pass one with `docker run -e NAME=value` (`compose.yaml` forwards `RELIEF_DEMO_SEED` from your shell; add other optional variables to `compose.yaml` if needed). Deploying your own copy does need a Cloudflare account and is described in [docs/en/maintenance.md](docs/en/maintenance.md).

## Working on the code

| Command                                    | What it does                                                                               |
| ------------------------------------------ | ------------------------------------------------------------------------------------------ |
| `vp run dev`                               | Development server                                                                         |
| `vp check --fix`                           | Format, lint and type check                                                                |
| `vp test`                                  | Unit tests (Node) and component tests (Chromium)                                           |
| `vp run hono:smoke`                        | Send the requests in `tools/hono-smoke.jsonl` to a dev server and check their status codes |
| `vp run build`                             | Production build: `fbtee:all`, `art`, then `vp build` (after `codegen`, `vp build` alone)  |
| `vp run db:generate` / `vp run db:migrate` | Create / apply database migrations                                                         |
| `vp run demo:seed`                         | Reset the local database to the sample data                                                |
| `vp run demo:seed:ledger`                  | Fund the sample accounts on testnet with real transactions                                 |
| `vp run docs:paths`                        | Check that every path named in the docs exists and every doc has its English twin          |
| `vp run env:init`                          | Write or complete `.env` from `env.example`; keeps values                                  |
| `vp run secrets:sync`                      | Put the alchemy stack's secrets the Worker lacks (`--dry-run`, `--rotate NAME`)            |
| `vp run deploy`                            | Deploy to Cloudflare                                                                       |

- **Before a change goes out:** `vp check` and `vp test` pass; after a docs change, `vp run docs:paths` and `vpx .agents/skills/doc-sync/scripts/check-sync.ts` too. CI (`.github/workflows/ci.yml`) runs on pushes to `main` and on pull requests, with no keys: `vp run env:init`, codegen, `docs:paths`, `check-sync.ts`, a translation check (`vp run fbtee:prepare` must leave no diff, and no entry may stay `"status": "new"`), a schema check (`vp run db:generate` must write no migration), then `vp check` and `vp test`. Checks in a real browser are in `.agents/skills/verify-eco/`. Push and deploy are the owner's decision.
- **Bun and Node:** production runs on workerd, so this only picks the runtime for local tools. `tools/run.sh` uses Bun when it is installed, else Node; `ECO_RUNTIME=node` forces Node. `vp dev`, `vp build`, `vp test` and `tools/audit.ts` always run on Node. `vp run build` and `vp run deploy` run `tools/art.ts` through `tools/run.sh`, so they follow the same choice.
- **Parallel work with [jj](https://jj-vcs.github.io/jj/):** one workspace per person or agent (`jj workspace add ../xrpeco-<name> --revision main`), one bookmark `feat/<name>` each, no git branches. Keep moves (rename, split, merge files) in their own change. An integrator rebases each bookmark onto `main` (`jj rebase --branch feat/<name> --onto main`) and never moves `main` onto a change that `jj log --revision 'conflicts()'` lists. `jj op log` and `jj undo` take back a mistake.
- **Heavy jobs:** run at most one or two of dev server, Playwright and `vp build` at a time on one machine; `vp dev` and `vp run hono:smoke` fight over the dependency pre-bundle. Stop servers when done, and run only the tests that cover your change (`vp test run <file>`).

## Built with

[Void](https://void.cloud) on Cloudflare Workers (D1 with Drizzle, KV, R2, Durable Objects, Queues), [Hono](https://hono.dev), React 19 with [fate](https://fate.technology), [Better Auth](https://better-auth.com) passkeys, [`xrp-dev`](https://www.npmjs.com/package/xrp-dev) for XRPL (signing in the browser only), Tailwind CSS with daisyUI 5, fbtee for translations, OpenRouter via Cloudflare AI Gateway with Workers AI fallback (the chat; `/mcp` serves the same tools and runs no model), and [Vite+](https://viteplus.dev) for format, lint, type check, test and build.

## Documentation

This `README.md` and `ROADMAP.md` are canonical English, with Japanese mirrors [README-ja.md](README-ja.md) and [ROADMAP-ja.md](ROADMAP-ja.md). The documents under `docs/` are canonical Japanese, with English mirrors at the same paths under `docs/en/` (kept in sync via `.agents/skills/doc-sync/SKILL.md`).

| Topic                                          | File                                                      |
| ---------------------------------------------- | --------------------------------------------------------- |
| What it does and doesn't do                    | [docs/en/requirements.md](docs/en/requirements.md)        |
| Emergency scenarios, scale & flood design      | [docs/en/emergency.md](docs/en/emergency.md)              |
| Architecture and data flow                     | [docs/en/architecture.md](docs/en/architecture.md)        |
| Production upgrades & extensions               | [docs/en/design-upgrades.md](docs/en/design-upgrades.md)  |
| What each ledger transaction means             | [docs/en/transactions.md](docs/en/transactions.md)        |
| Transaction flows by kind, and their redesigns | [docs/en/tx/](docs/en/transactions.md#transaction-flows)  |
| State charts and the rules checked             | [docs/en/charts/README.md](docs/en/charts/README.md)      |
| Users and failure modes                        | [docs/en/product.md](docs/en/product.md)                  |
| Hackathon notes (submission & pitch)           | [docs/en/hackathon.md](docs/en/hackathon.md)              |
| AI damage oracle: method and tiers             | [docs/en/oracle.md](docs/en/oracle.md)                    |
| Threats, secrets and trust                     | [docs/en/security.md](docs/en/security.md)                |
| Identity and residence credentials             | [docs/en/identity.md](docs/en/identity.md)                |
| Accounts, keys and host changes                | [docs/en/accounts.md](docs/en/accounts.md)                |
| XRPL research notes (dated)                    | [research/README.md](research/README.md)                  |
| Deploying and incidents                        | [docs/en/maintenance.md](docs/en/maintenance.md)          |
| Testing                                        | [docs/en/testing.md](docs/en/testing.md)                  |
| Technology choices                             | [docs/en/tech.md](docs/en/tech.md)                        |
| Visual design and wording                      | [DESIGN.md](DESIGN.md)                                    |
| Known problems and open questions              | [docs/en/problems.md](docs/en/problems.md)                |
| Code quality gates and UI strings              | [docs/en/pattern.md](docs/en/pattern.md)                  |
| Where to look first                            | [docs/en/references.md](docs/en/references.md)            |
| Demo: data, accounts, video, cutover           | [docs/en/demo/README.md](docs/en/demo/README.md)          |
| Roadmap (EN canonical / JA mirror)             | [ROADMAP.md](ROADMAP.md) / [ROADMAP-ja.md](ROADMAP-ja.md) |
| Security reports                               | [SECURITY.md](SECURITY.md)                                |

## License

MIT, see [LICENSE](LICENSE). Security reports: [SECURITY.md](SECURITY.md).

The illustrations on a few screens and in the demo video are by [いらすとや](https://www.irasutoya.com/), who keeps the copyright. They are not in this repository and not under its licence: `vp run art` downloads the ones the app shows into `public/art` (the build, the deploy and `dev:setup` run it). If a download fails during `dev:setup` or the Docker build, setup goes on and that drawing's place stays empty.
