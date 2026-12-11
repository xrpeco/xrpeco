# Hanko stamps and vouchers

> English translation of [tokens.md](../../tx/tokens.md). The Japanese file is the source; where they differ, it wins.

Flows of the NFT (XLS-20, XLS-46) and MPT (XLS-33) transactions. Why the voucher issuer is separate from the donation box is in [architecture.md](../architecture.md#vouchers-and-disaster-certificates), the multisig design for the issuer is in [design-upgrades.md](../design-upgrades.md#6-multisig-for-the-mpt-voucher-issuer-not-implemented), the common rules are in [transactions.md](../transactions.md), and the diagrams read as described in [Transaction flows](../transactions.md#transaction-flows).

## Hanko stamp (per-box DynamicNFT)

```mermaid
sequenceDiagram
  actor D as Donor
  participant A as App (/hanko)
  participant S as Server (/api/hanko-nft)
  participant I as IPFS (Pinata)
  participant L as XRPL ledger
  A->>L: Read donor's account_tx and account_nfts
  A->>A: Compute per-box ledger state (arrived / held / released / returned / reported) and build state tag s
  A->>S: POST { address, box } (no signature needed)
  S->>L: Recount this box's state from the donor's history (503 if unreadable, 409 no_gifts if no gift or pledge)
  S->>I: Pin the metadata JSON (CID v1)
  S-->>A: ipfs://<CID> (or a URL on the first AUTH_ORIGINS origin when it cannot pin)
  alt No stamp NFT for this box yet
    D->>L: NFTokenMint (tfMutable, taxon HANKO_STAMP_TAXON, URI ipfs://<CID>)
    Note over D,L: Fee: donor / Reserve: adds 1 object on donor only when a new NFTokenPage (up to 32 NFTs) is created (freed when all NFTs on the page are burned)
  else Stamp NFT exists and state tag s changed
    D->>L: NFTokenModify (update URI of the same NFTokenID to the new ipfs://<CID>)
    Note over D,L: Fee: donor / Reserve: no change (0 objects)
  end
  Note over A,I: Readers fetch the metadata from a gateway and take the box and state tag from its attributes
```

Code: `src/xrpl/hankoNft.ts` (`mintHankoStampTx`, `modifyHankoStampTx`, `readHankoStampNfts`, `parseHankoStampUri`, `hankoStampMetadata`, `hankoStampUri`), `src/hanko/hanko.ts`, `src/ui/HankoStamp.tsx`, `routes/api/hanko-nft.ts`, `src/lib/ipfs.ts` (`pinJsonToIpfs`).

## Vouchers (MPT)

```mermaid
sequenceDiagram
  actor B as Donation box
  actor O as Voucher issuer (organizer)
  actor H as Recipient
  actor M as Shop
  participant L as XRPL ledger
  opt Fund a dedicated issuer account
    B->>L: Payment XRP (Destination issuer, Memo voucher-fund with the box id)
    Note over B,L: Fee: donation box / Reserve: 0 objects (base reserve 1 XRP+ if not yet activated)
  end
  O->>L: MPTokenIssuanceCreate (Flags 0x66, MaximumAmount = count, metadata with box, expiry, face value)
  Note over O,L: The screen refuses when funding is below count × face / Fee: issuer / Reserve: 1 MPTokenIssuance object held by issuer (freed on destroy)
  H->>L: MPTokenAuthorize (opt in; the shop M does the same)
  Note over H,L: The screen offers this only to an account holding the issuer's accepted ECO_UKETORI or ECO_SHOP / Fee: holder (H and M) / Reserve: 1 MPToken object per holder (freed by tfMPTUnauthorize at zero balance)
  O->>L: MPTokenAuthorize (Holder H; only accounts holding an accepted ECO_UKETORI or ECO_SHOP from this issuer; same for M)
  O->>L: Payment voucher MPT (to recipient H; tecNO_AUTH to an account not allowed)
  H->>L: Payment voucher MPT (spend at shop M)
  opt A holder's ECO_UKETORI or ECO_SHOP expired or was deleted
    O->>L: MPTokenAuthorize (tfMPTUnauthorize, Holder; every such holder, Batch INDEPENDENT)
    Note over O,L: Lands with a balance left. The holder can then neither send, not even to the issuer, nor receive (tecNO_AUTH); Clawback still works / Fee: issuer / Reserve: 0 objects
  end
  M->>M: Sign the redemption Batch on /vouchers/redeem and hand it to the issuer by QR or link
  O->>L: account_info of the issuer and the shop (each next Sequence is still the one the request names, and its LastLedgerSequence has not passed)
  Note over O,L: Otherwise the screen sends nothing and asks the shop for a new request
  O->>L: Batch ALL_OR_NOTHING (outer signed by the shop, the issuer's signature in BatchSigners)
  Note over O,L: Inner 1: voucher MPT shop → issuer / Inner 2: count × face XRP issuer → shop (Memo payout with inner 1's hash). Both land or neither does
  Note over O,L: Fee: the shop pays the outer Batch / Reserve: 0 objects
  opt Holder reclaims the reserve after using all vouchers
    H->>L: MPTokenAuthorize (tfMPTUnauthorize, zero balance only)
    Note over H,L: Fee: holder / Reserve: frees the holder's 1 MPToken object
  end
  alt Unused vouchers after expiry
    O->>L: mpt_holders (Clio): every MPToken of this issuance, all pages read on one ledger
    O->>L: MPTokenIssuanceSet (tfMPTLock, no Holder, once), then Clawback from every holder but a registered shop (Batch INDEPENDENT, 8 at a time)
    Note over O,L: Holders can no longer pay each other (tecLOCKED). Returns to the issuer, a shop's redemption Batch and Clawback still land / Fee: issuer / Reserve: holder MPToken objects are freed after zero balance + unauthorize
  end
```

Code: `src/xrpl/voucher.ts` (`fundVoucherIssuerTx`, `issueVoucherTx`, `authorizeVoucherTx`, `readCanHold`, `allowHolderTx`, `withdrawHolderTx`, `endedHolders`, `unauthorizeVoucherTx`, `sendVoucherTx`, `redemptionBatchTx`, `readRedemptionRequest`, `readRedemptionCurrent`, `approveRedemption`, `readVoucherHolders`, `expiredClawbacks`, `lockVoucherTx`, `expiredReturnTxs`, `clawbackVoucherTx`, `isBoxVoucher`, `readBoxVouchers`, `readVoucherFundings`, `redeemMemo`), `src/xrpl/keys.ts` (`signBatchSigner`), `pages/vouchers.tsx`, `pages/vouchers/redeem.tsx`, `src/ui/VoucherOptIn.tsx`, `src/ui/organizer/FundVoucherIssuer.tsx`, `src/ui/organizer/OrganizerIssue.tsx`, `src/ui/organizer/OrganizerManage.tsx`, `src/ui/MyVouchers.tsx`, `src/campaign/ui/BoxVouchers.tsx`.

- Issuance: `Flags` is `0x66` (`tfMPTCanLock`, `tfMPTRequireAuth`, `tfMPTCanTransfer`, `tfMPTCanClawback`). `tfMPTCanEscrow` is not set. The metadata's `ai` holds the box id (`box`), the expiry (`expires`) and the face value (`face`, `{ currency: 'XRP', value }`), and `MaximumAmount` is the number issued. The screen refuses to issue when the funding (the issuer's XRP) is below count × face.
- Holder allow-list: recipients and shops send their own `MPTokenAuthorize`, and the issuer allows them with an `MPTokenAuthorize` naming the `Holder`. The issuer allows only accounts holding an unexpired `ECO_UKETORI` or `ECO_SHOP` that it issued and the holder accepted (`allowHolderTx`). For such an issuance, the opt-in button shows only to an account the issuer can allow (`readCanHold`), so nobody else locks the owner reserve for an allowance that never comes.
- Ended credentials: the issuer's manage screen lists holders it still allows whose `ECO_UKETORI` or `ECO_SHOP` expired, was deleted or was never accepted (`endedHolders`), and one button withdraws every allowance (`withdrawHolderTx`, signed by the issuer's own wallet in the browser). A withdrawn holder keeps its balance but can neither send, not even to the issuer, nor receive; the issuer can claw the balance back. To undo it, the issuer issues the credential again and allows the account.
- Redemption: the issuer reads the `Batch` whose outer the shop signed, and adds `BatchSigners` and sends it only when its inners equal what `redemptionBatchTx` builds from the same count and sequences (`readRedemptionRequest`). The shop's request must be signed with the shop account's master key; the app refuses a regular key (`signerMatchesAccount`, as offline payments and x402 also do). The `BatchSigner` signature covers the prefix, flags and inner IDs that XLS-56 describes, plus the outer account, the outer Sequence and the signer's account ID. rippled 3.4.1 and later check it in that form in `STTx::checkBatchSingleSign` (`signBatchSigner`).
- A redemption request goes stale: each inner uses its own account's Sequence, so the request names the issuer's next Sequence and the shop's. Once either account sends anything else, or the request's `LastLedgerSequence` passes, the Batch still lands but applies neither inner, and the shop pays the fee (testnet below). Before co-signing, the issuer's screen reads both accounts' next Sequence and the current ledger (`readRedemptionCurrent`). On a mismatch it sends nothing and asks the shop to sign a new request. Of two requests signed against the same issuer Sequence, only the first one approved can land.
- Expiry: the issuer locks the whole issuance once with `tfMPTLock` and no `Holder` (`lockVoucherTx`), then claws back every unspent balance except a registered shop's (an accepted, unexpired `ECO_SHOP` from the issuer) (`expiredClawbacks`, `expiredReturnTxs`). A shop's vouchers are owed to it in XRP, and the lock still lets it redeem. The holders come from the ledger, not from the issuer's payments: Clio's `mpt_holders` lists every `MPToken` of the issuance, in pages of up to 100 (`readVoucherHolders`). So a holder who got vouchers from another holder is found, however long the issuer's history is. Only Clio answers `mpt_holders` (xrpl.org, clio-methods/mpt_holders); xrpld answers `unknownCmd`, and the screen then shows the error.
- Box link: a voucher appears under "This box's vouchers" on the box page (`/c/<id>`) only when its metadata's `box` names the box and the box's own account paid the issuer a `voucher-fund` Payment naming that box id (`isBoxVoucher`; `src/xrpl/__tests__/voucher.test.ts` checks that a voucher naming another box, or lacking the box's payment, is not shown). The card shows the face value, how many are still out, and the share the issuer can pay at face value: its spendable XRP (balance minus the base and owner reserves) ÷ (`OutstandingAmount` × face value), capped at 100% (`payableShare`). The box's newest 2000 `account_tx` entries and its first 3 funded issuers are searched; past either, the card says the list may be missing an older voucher.
- Partial history: `/vouchers` and the issue form read the issuer's newest 2000 entries for `voucher-fund` payments, and the wallet reads its own newest 2000 for returns to the box at expiry. Each says so when older entries were left unread.
- Screens: on `/vouchers?issuer=…` anyone reads the terms (the box it comes from, face value, expiry, shops) and opts in. `/vouchers`, opened as its own issuer, issues, approves holders, hands out, approves redemptions, locks and claws back. On `/vouchers/redeem` a shop signs the redemption `Batch`. `/c/<id>` shows "This box's vouchers" above, and `/wallet` shows the vouchers held, their expiry and the shops that take them.
- Older issuances without a face value (`Flags` `0x62`) still read. Their redemption has the issuer enter the amount by hand. They are not allow-listed (anyone can opt in, and vouchers can go to accounts that are not shops), the ledger does not enforce their expiry, and their cap is unrelated to the funding. MPT flags cannot change after issuing (DynamicMPT is not enabled on testnet or mainnet), so older vouchers are spent or left until they expire, and new vouchers come from a new issuance that holders opt in to again.

Testnet check (rippled 3.5.0-rc6, issuance ID `0004C018D959784BEBBE80F34FA811E140F7BC444CB0018A`):

| What was checked                               | Transaction hash                                                   | Result                                                 |
| ---------------------------------------------- | ------------------------------------------------------------------ | ------------------------------------------------------ |
| Issue with Flags 0x66, MaximumAmount 10        | `F854819DDB825400A35C384AE39596A9A92583BC852D43D326E01F28CAEA224F` | tesSUCCESS                                             |
| Send to an account not allowed (A)             | `3A1F43045CE7073855F5BD62F9B6D8E3CD1C80B4418CD0D6491FB030664F1A54` | tecNO_AUTH                                             |
| Send over the cap (B, 11 > 10)                 | `15CFDA4EB6662FE6014C363E1CA828CE20737A4290AD38EAB791280BA1E4E51E` | tecPATH_PARTIAL                                        |
| Lock (D)                                       | `56636AE8470AA79C66B2F42762436526B45713076FDCB8518DDE314446AA0B81` | tesSUCCESS                                             |
| Locked holder pays a shop                      | `17E411A531B5E1119D6F6B092A4887C4239C4128EC26A5E383A985CC87F1BF74` | tecLOCKED                                              |
| Locked holder sends back to the issuer         | `B410EEF01BF90B984B63BC3D1ACEBD310CBD9F0FEFACB7D7FA83E0F730B05C9F` | tesSUCCESS                                             |
| Redemption Batch (C, ALL_OR_NOTHING, 1 signer) | `DF096F0351B802976DDA65758590B49520E2DA04BA916F27138DF8FE89F4EB66` | tesSUCCESS. Shop vouchers 3 → 0, XRP +3 XRP − 50 drops |
| Inner: 3 vouchers shop → issuer                | `10825793D78DC9ACED992979818CC22C1325215FE26D9ED33C3F4ED47FFB2044` | tesSUCCESS (`ParentBatchID` is the Batch above)        |
| Inner: 3 XRP issuer → shop (Memo payout)       | `41F5F81088CAE308F555D56B6AA80DDB0B265D6B445227D9577B5BAB16AD4101` | tesSUCCESS (`ParentBatchID` is the Batch above)        |
| Claw back the rest                             | `62D3B59DB9A259E49EA5D8D96BDB65E5E4C56B083136A5497BCC775B600D07ED` | tesSUCCESS. Outstanding 0                              |

Testnet check of the issuance-wide lock, the withdrawn allowance and a stale redemption request (rippled 3.5.0-rc6; issuances `0004D3A3528D2CC57B9E3D888E79CED5137CD961A7DB85D5` for the lock, `0004D3AB528D2CC57B9E3D888E79CED5137CD961A7DB85D5` for the withdrawal, `0004D433101DE334D13268E2B9706517604FCE23DBD0275F` for the stale request):

| What was checked                                             | Transaction hash                                                   | Result                                                                         |
| ------------------------------------------------------------ | ------------------------------------------------------------------ | ------------------------------------------------------------------------------ |
| Holder A pays holder B (B never received from the issuer)    | `2CDE9C94DCF2ED8225001EFCFE3250768317C41AF3B45A65CB823D1351799B19` | tesSUCCESS                                                                     |
| Issuance-wide lock (no Holder)                               | `344970F21917226C1ABA9C079B1CA524568B18151EC98ADEAF0109280F861F61` | tesSUCCESS. Issuance Flags 0x67                                                |
| A pays B while locked                                        | `4C1A3806311178EFE7381F18FC2E78A0C832CEC0A53136DD6412193AAFA5B43E` | tecLOCKED                                                                      |
| B sends back to the issuer while locked                      | `D8DB2D07CD71927DDA7B265D38F2562DB3F0264AD4885EF9089DC7F331868486` | tesSUCCESS                                                                     |
| Redemption Batch from A while locked                         | `B35BCA045537C683F76AFDF11A5A214D3F998AB09ED15AE65CFF475EA52702CD` | tesSUCCESS. Inners `3BB0005E…` and `01FE3E3E…` tesSUCCESS                      |
| Clawback from A while locked                                 | `728AFEF44D7BDA867AA8579C20249D01617DFC88FDBDB314D682AD94F53B9F3C` | tesSUCCESS                                                                     |
| Clawback from B while locked (`mpt_holders` listed B)        | `242745B5E1C06151C525A3094E18F37F16BA0F3B0A4259F4DACF926B1F875C6C` | tesSUCCESS                                                                     |
| Issuer withdraws C's allowance with 3 vouchers held          | `7EC96283C15FDCD7F8D2D1FA57082F86B4C3B401D134CA87DF85B8CBE6A2E328` | tesSUCCESS. C's MPToken Flags 0, balance 3                                     |
| Withdrawn C pays holder D                                    | `6F3490B8F5F5F6D01E4050D70096D0AD81DB81D152F53103FDA5F805C42FDE46` | tecNO_AUTH                                                                     |
| D pays withdrawn C                                           | `4E54E45832F9A55524F0095DE6F1E1D34F7995E0025D27FDD4A5661FE656F972` | tecNO_AUTH                                                                     |
| Withdrawn C sends back to the issuer                         | `E0495440AB3E0C9EF3478FA990242DFD264AA289747FC61AEA404CF6B1A13A82` | tecNO_AUTH                                                                     |
| Clawback from withdrawn C                                    | `64B4B0397A616347D52C49BC131B08C264B2B2B9AA916B1F021503BD1A68D69C` | tesSUCCESS                                                                     |
| The issuer sends an AccountSet after a shop signed a request | `3F085513900CA99C5037EF2ECA05DF341601A96881C63B776F431671BDAA4AD7` | tesSUCCESS. `readRedemptionCurrent` now says stale                             |
| That stale request, approved anyway                          | `2A01B59267B6B9D2EF33DA970E095B9989C6B5CE91B2F05AB358142453DD9662` | tesSUCCESS, but neither inner is on the ledger. Shop paid 50 drops, vouchers 3 |
| A request the shop signed again with fresh sequences         | `6C86D0241DFDFA1560DAD3C206C4D018E5F6B26ED266114B82E3DBB69877BAA4` | tesSUCCESS. Inners `771837B9…` and `EF05F3E0…` tesSUCCESS, vouchers 3 → 2      |

What the expired-voucher recall decides is in the diagram in [architecture.md](../architecture.md#vouchers-and-disaster-certificates).

## Hanko stamps on IPFS

### Primary sources

- `NFTokenMint`'s `URI` is up to 256 bytes and the ledger does not check its content. It can hold HTTP(S), IPFS, data URLs and so on (xrpl.org NFTokenMint).
- XLS-46: an NFT minted with `tfMutable` can have its `URI` changed with `NFTokenModify` by the issuer (or an account the issuer allowed). The donor is the stamp's issuer, so only the donor can change it.
- XLS-24: the metadata is JSON (`schema`, `nftType`, `name`, `description`, `image`), with `ipfs://` in the examples. xrpeco uses the `art.v0` schema (`ART_V0_SCHEMA`).
- IPFS Trustless Gateway: data requested by CID can be checked locally without trusting the gateway.

### Pinning (`POST /api/hanko-nft`)

- Before minting or updating a stamp, the screen sends `{ address, box }` and signs `NFTokenMint` or `NFTokenModify` with the `uri` it gets back. No signature or login is needed.
- The server recounts this box's state from the donor's ledger history and pins only that content. It never pins content the user sent or a D1 copy. If the ledger cannot be read it answers 503 `ledger_unavailable`; if there is no gift or pledge to that box, 409 `no_gifts`.
- The content is XLS-24 `art.v0` JSON with the SVG image inlined as `data:image/svg+xml`. Its `attributes` hold the donor (`Giver`), the box id (`Box ID`), the state tag (`State Tag`), and the ledger range that set the state (`Box Address`, the last ledger index counted `Last Ledger Index`, and the SHA-256 of the sorted gift hashes `Gifts SHA-256`). Anyone can recount from the ledger and compare.
- Pinata is asked for a CID v1 (`pinataOptions.cidVersion: 1`). The same content gets the same CID back from the KV SHA-256 cache without a new pin.
- Caps: 100 a day (`PINS_PER_DAY`), 20 a day per address (`PINS_PER_ADDRESS_PER_DAY`), and `RATE_STRICT` on the POST.
- When it cannot pin (no Pinata key, a cap reached, Pinata failing), it answers a URL on the first `AUTH_ORIGINS` origin, never the request origin (`<origin>/api/hanko-nft?address=…&box=…&s=…`). A stamp with this URL is redrawn by the server from the ledger and D1's box row on every read.

### Readers

- `parseHankoStampUri` and `readHankoStampNfts` (`src/xrpl/hankoNft.ts`) treat a token as an xrpeco stamp only when its URI is `ipfs://` or a URL on one of the `AUTH_ORIGINS` hosts (`siteHostsOf`, the same as `src/xrpl/did.ts`).
- An `ipfs://` stamp's metadata is fetched from the gateway (`PINATA_GATEWAY`), and the box and state tag come from its `attributes`. If the metadata's donor differs from the NFT's `Issuer`, it is not a stamp.
- When the CID is v1, raw, sha2-256 (`bafkrei…`), the SHA-256 of the bytes the gateway returned is compared with the CID, and `contentVerified` is `true` only when they match. A mismatch puts the stamp among the unreadable ones. dag-pb and v0 CIDs and URL stamps cannot be checked this way, so they read with `contentVerified: false`.
- Pinata returns a small JSON as a raw CIDv1 (`bafkrei…`), so the stamps the app pins pass this check. A stamp made on testnet (NFT `0010000089248E52CD181531EAEADB3C9385EA473301DC8AE1D85E21000507CF`) read with `contentVerified: true` both after its mint and after its update.
- Unreadable stamps (gateway failure, content mismatch) are not skipped: they show as "could not load", and while any is unreadable no new stamp is minted.
- `stampAction` (`src/xrpl/hankoNft.ts`) compares the metadata's state tag with the one the screen built from the ledger and offers an update when they differ; while any stamp is unreadable it offers no mint.
- The stamp book reads the gateway from the browser, so the CSP `connect-src` lists `https://gateway.pinata.cloud` (`middleware/00.secure-headers.ts`).

The ledger transactions are the same as for URL stamps (`NFTokenMint` and `NFTokenModify`, same flags and taxon). A stamp with a URL URI changes to `ipfs://` the next time its owner updates it.

### Remaining dependency

- Pinning relies on xrpeco's Pinata account. If a pin is dropped, the stamp stops reading. Pinning the same JSON again restores it, but the CID only matches when the pin settings (CID version, chunking) are the same (unverified).
- Finding the box before a pin and redrawing URL stamps read D1's `campaign` row.
