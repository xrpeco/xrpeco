# XRP Ledger core: how it works (for developers)

last checked: 2026-12-05

## Summary

1. Accounts must hold a reserve: 1 XRP base plus 0.2 XRP per owned object. [VERIFIED: https://xrpl.org/docs/concepts/accounts/reserves]
2. Every transaction burns a fee. Result codes (tes, tec, tef, tel, tem, ter) decide whether a transaction is applied and whether the fee is charged. [VERIFIED: https://github.com/XRPLF/rippled/blob/develop/include/xrpl/protocol/TER.h]
3. Consensus runs on a Unique Node List (UNL). Under 20% faulty trusted validators, consensus continues. [VERIFIED: https://xrpl.org/docs/concepts/consensus-protocol]
4. Escrow, payment channels, checks, trust lines, DEX/AMM, NFTs, multi-signing and tickets are the main features for value, tokens and authorization.
5. Mainnet and testnet both report 1 XRP base reserve and 0.2 XRP owner reserve on 2026-12-02 (live `server_info`). [VERIFIED: live RPC, see Sources]

## Changes since last check (2026-12-05)

- Reserves (1 XRP base, 0.2 XRP owner) and the base fee (10 drops) are unchanged on mainnet and testnet (`server_info` and `fee`, 2026-12-05). The 2026-12-02 values are the same.
- Validated ledgers read on 2026-12-05: mainnet 108782638 to 108782708, testnet 246662 to 246726. The 2026-12-02 notes below cite 108709428 (mainnet) and 160181 (testnet).
- Not re-read on 2026-12-05: the xrpl.org consensus and transaction-cost pages. Only the live values above were checked.

## Reserves (accounts)

Each account must keep a base reserve. Each owned ledger object adds an owner reserve. [VERIFIED: https://xrpl.org/docs/concepts/accounts/reserves] The page lists mainnet values of 1 XRP base and 0.2 XRP per item. [VERIFIED: https://xrpl.org/docs/concepts/accounts/reserves] Live `server_info` on `https://xrplcluster.com/` (2026-12-02, validated ledger 108709428) reports `reserve_base_xrp: 1` and `reserve_inc_xrp: 0.2`. [VERIFIED: live RPC `server_info`, 2026-12-02] Testnet `https://s.altnet.rippletest.net:51234/` (2026-12-02, ledger 160168, build 3.5.0-rc6) reports the same values. [VERIFIED: live RPC `server_info`, 2026-12-02]

The reserve is not spendable. You can recover some of it by deleting the account. [VERIFIED: https://xrpl.org/docs/concepts/accounts/reserves] The first two trust lines need only the base reserve. [VERIFIED: https://xrpl.org/docs/concepts/accounts/reserves]

- Main transactions: `Payment` (funding), `AccountDelete`, `AccountSet`.
- Common mistake: sending an amount under the reserve to a new address. The account is not created. [VERIFIED: https://xrpl.org/docs/concepts/accounts/reserves]

## Transaction lifecycle and result codes

A transaction is signed, submitted, and goes into a ledger. The engine returns a result code (TER). The prefix tells the class. [VERIFIED: https://github.com/XRPLF/rippled/blob/develop/include/xrpl/protocol/TER.h]

| Class | Range        | Meaning                                               | Applied? | Fee charged? | Forwarded?                         |
| ----- | ------------ | ----------------------------------------------------- | -------- | ------------ | ---------------------------------- |
| tes   | 0            | Success                                               | Yes      | Yes          | Yes [VERIFIED: TER.h]              |
| tec   | 100–255      | Claim fee only: failed on ledger state, sequence used | Yes      | Yes          | Yes [VERIFIED: TER.h]              |
| tef   | -199 to -100 | Failure: cannot succeed on this ledger                | No       | No           | No [VERIFIED: TER.h]               |
| tel   | -399 to -300 | Local error: fee too low for this server              | No       | No           | No [VERIFIED: TER.h]               |
| tem   | -299 to -200 | Malformed: cannot succeed in any ledger               | No       | No           | No; reject [VERIFIED: TER.h]       |
| ter   | -99 to -1    | Retry: may succeed later                              | No       | No           | Only `terQUEUED` [VERIFIED: TER.h] |

- `tec` is the key class. The fee is burned and the sequence number advances, but the intended effect does not happen. [VERIFIED: TER.h]
- Finality: a validated ledger is final. A `tesSUCCESS` in a validated ledger is final. Check the `validated` flag before you trust a result. [UNVERIFIED: confirm wording on https://xrpl.org/docs/concepts/transactions]
- Main transactions: any; check `meta.TransactionResult`.
- Common mistake: treating every non-`tesSUCCESS` as "nothing happened". A `tec` burns the fee. Retry logic that resubmits a `tec` double-spends the fee and may never succeed.

## Consensus, validators and the UNL

Validators run consensus over a Unique Node List (UNL). [VERIFIED: https://xrpl.org/docs/concepts/consensus-protocol] As long as fewer than 20% of trusted validators are faulty, consensus continues. Confirming an invalid transaction needs over 80% of trusted validators to collude. [VERIFIED: https://xrpl.org/docs/concepts/consensus-protocol] Live `server_state` on mainnet (2026-12-02) reported state `full` and 163 peers. [VERIFIED: live RPC `server_state`, 2026-12-02]

- Main transactions: none for users. Validator config is off-ledger.
- Common mistake: assuming the UNL is the list of all validators. Each node chooses its own UNL, and overlap between UNLs decides safety. [UNVERIFIED: confirm overlap rule in consensus doc]

## Fees

Every transaction must burn XRP as a fee. This protects the ledger from spam. [VERIFIED: https://xrpl.org/docs/concepts/transactions/transaction-cost] Live `fee` on mainnet (2026-12-02) reported `base_fee` 10 drops, `open_ledger_fee` 10 drops and `median_fee` 5000 drops. [VERIFIED: live RPC `fee`, 2026-12-02] The fee rises under load (escalation). [UNVERIFIED: confirm escalation formula in transaction-cost doc]

- Main transactions: all. The `Fee` field sets the amount.
- Common mistake: hard-coding a fee. Fetch `fee` before you submit, and handle `telINSUF_FEE_P` by retrying with a higher fee. [UNVERIFIED: confirm error name]

## Trust lines and issued tokens

A trust line links two accounts for one currency. It holds a balance between them. The holder opts in with a trust line; the issuer does not hold the holder's funds on its own account. [UNVERIFIED: confirm on https://xrpl.org/docs/concepts/tokens/fungible-tokens/trust-lines-and-tokens — page fetch returned no usable text]

- Main transactions: `TrustSet`, `Payment` (issued currency), `AccountSet` (flags).
- Common mistake: sending an issued token before the recipient has a trust line. The payment fails with a `tec` class code (no line). [UNVERIFIED: exact code name]

## Escrow

An escrow locks XRP or fungible tokens. The funds can't be used or destroyed until the conditions are met. When the conditions are met, the escrow object is destroyed and funds go to the recipient. [VERIFIED: https://xrpl.org/docs/concepts/payment-types/escrow]

- Main transactions: `EscrowCreate`, `EscrowFinish`, `EscrowCancel`.
- Common mistake: using `CancelAfter` or `FinishAfter` as a wall-clock time. These use Ripple epoch seconds. [UNVERIFIED: confirm epoch in escrow doc]

## Payment channels

A channel locks XRP for repeated off-ledger payments. The payer signs claims. The payee redeems them on ledger. Each off-ledger step is instant. [VERIFIED: https://xrpl.org/docs/concepts/payment-types/payment-channels] The payer can add XRP with `PaymentChannelFund`. The payee closes with `PaymentChannelClaim` and the `tfClose` flag. [VERIFIED: https://xrpl.org/docs/concepts/payment-types/payment-channels]

- Main transactions: `PaymentChannelCreate`, `PaymentChannelFund`, `PaymentChannelClaim`.
- Common mistake: the payee never claims. Funds stay locked until the channel expires. [UNVERIFIED: confirm expiry rule in channel doc]

## Checks

A check is a deferred payment. The sender creates it with `CheckCreate`, which names the recipient. The recipient cashes it with `CheckCash` and the check object is destroyed. [VERIFIED: https://xrpl.org/docs/concepts/payment-types/checks] The check is not guaranteed. The recipient can ignore it.

- Main transactions: `CheckCreate`, `CheckCash`, `CheckCancel`.
- Common mistake: treating a check as paid. Only a cashed check moves value. [VERIFIED: https://xrpl.org/docs/concepts/payment-types/checks]

## DEX and AMM

The XRPL has a built-in order book (DEX). Offers are placed with `OfferCreate` and removed with `OfferCancel`. [UNVERIFIED: confirm on https://xrpl.org/docs/concepts/tokens/decentralized-exchange] AMMs are pools that hold two assets. They charge a percentage trading fee. Liquidity providers earn that fee. [VERIFIED: https://xrpl.org/docs/concepts/tokens/decentralized-exchange/automated-market-makers] A frozen LP token blocks `CheckCash` from that sender. [VERIFIED: AMM doc]

- Main transactions: `OfferCreate`, `OfferCancel`, `AMMCreate`, `AMMDeposit`, `AMMWithdraw`, `AMMVote`, `AMMBid`.
- Common mistake: ignoring the AMM when placing an offer. Liquidity may sit in the pool, not in the book. [UNVERIFIED: confirm routing behaviour]

## NFTs

Users can mint, hold, buy, sell and burn NFTs. [VERIFIED: https://xrpl.org/docs/concepts/tokens/nfts] Owner reserve for NFTs rises only when the ledger needs a new page to store more tokens. [VERIFIED: https://xrpl.org/docs/concepts/tokens/nfts]

- Main transactions: `NFTokenMint`, `NFTokenCreateOffer`, `NFTokenAcceptOffer`, `NFTokenCancelOffer`, `NFTokenBurn`.
- Common mistake: storing large media on-ledger. The URI field should point to off-ledger data. [UNVERIFIED: confirm URI size limit]

## Multi-signing

A multi-sign setup uses a signer list. It defines the addresses that can authorize transactions. [VERIFIED: https://xrpl.org/docs/concepts/accounts/multi-signing] An account can combine multi-signing, a master key and a regular key. You can disable the master key so only multi-signing works. [VERIFIED: https://xrpl.org/docs/concepts/accounts/multi-signing]

- Main transactions: `SignerListSet`, any transaction with `Signers`.
- Common mistake: disabling the master key before the signer list is set and tested. You can lock yourself out. [VERIFIED: multi-signing doc, use-case logic]

## Tickets

A ticket reserves a sequence number. Transactions can use it out of order. [UNVERIFIED: confirm on https://xrpl.org/docs/concepts/transactions/tickets — fetch returned no usable text]

- Main transactions: `TicketCreate`, any transaction with `TicketSequence`.
- Common mistake: creating tickets and forgetting they take owner reserve. [UNVERIFIED: confirm reserve for tickets]

## Feature fit (for misuse audit)

One line each. "Fit" means the feature is designed for that use.

| Feature                          | On-ledger attestation                                                                                   | Data storage                                               | Holding funds                                                           |
| -------------------------------- | ------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------- | ----------------------------------------------------------------------- |
| Accounts and reserves            | No: no attestation object                                                                               | Poor: reserve cost per object                              | No: reserve is not spendable                                            |
| Transaction and results          | No: a result is not a claim                                                                             | No                                                         | No                                                                      |
| Consensus and UNL                | No                                                                                                      | No                                                         | No                                                                      |
| Fees                             | No                                                                                                      | No: fee per write                                          | No                                                                      |
| Trust lines and tokens           | Partial: balance records                                                                                | No                                                         | Partial: issuer-side balance, not custody                               |
| Escrow                           | No                                                                                                      | No                                                         | Yes: locks funds until conditions are met                               |
| Payment channels                 | No                                                                                                      | No                                                         | Yes: locks XRP for one payee; claims redeem it until the channel closes |
| Checks                           | Partial: a promise, not an attestation                                                                  | No                                                         | No: funds move only on cash                                             |
| DEX and AMM                      | No                                                                                                      | No                                                         | Partial: AMM pools hold funds                                           |
| NFTs                             | Partial: token as record                                                                                | Poor: URI only, not for bulk data                          | No                                                                      |
| Multi-signing                    | No                                                                                                      | No                                                         | No: authorization only                                                  |
| Tickets                          | No                                                                                                      | No                                                         | No                                                                      |
| Credentials (XLS-70)             | Yes: an issuer's claim about a subject; its meaning is the issuer and type together                     | Poor: URI only (256 bytes)                                 | No                                                                      |
| DID (XLS-40)                     | Partial: the account's own statement about itself                                                       | Partial: URI, Data, DIDDocument (256 bytes each)           | No                                                                      |
| Memos                            | No: anyone can write any memo                                                                           | Partial: annotates one transaction, not a queryable record | No                                                                      |
| Source/Destination tags          | No: self-declared, "no direct on-ledger functionality"                                                  | No                                                         | No                                                                      |
| `xrp-ledger.toml` `[[ACCOUNTS]]` | Partial: the domain claims accounts it operates; two-way only when the account's `Domain` names it back | No                                                         | No                                                                      |

Sources for the added rows: [XLS-70](https://github.com/XRPLF/XRPL-Standards/blob/master/XLS-0070-credentials/README.md), [XLS-40](https://github.com/XRPLF/XRPL-Standards/blob/master/XLS-0040-decentralized-identity/README.md), [Source and Destination Tags](https://xrpl.org/docs/concepts/transactions/source-and-destination-tags), [xrp-ledger.toml](https://xrpl.org/docs/references/xrp-ledger-toml). [VERIFIED: XrplMisuseAudit read them on 2026-12-02]

## Open questions

- Confirm the exact result code names for trust line, ticket and fee errors on the tec, tel and tem pages.
- Confirm the escalation formula for fees on `transaction-cost`.
- Confirm overlap rule for UNLs in the consensus doc.
- Confirm NFT URI limit and ticket reserve cost.
- Re-run the live `fee` and `server_info` calls before any release; reserve values can change by fee voting.

## Sources

- https://xrpl.org/docs/concepts/accounts/reserves — reserves (checked 2026-12-02)
- https://github.com/XRPLF/rippled/blob/develop/include/xrpl/protocol/TER.h — result classes (checked 2026-12-02)
- https://xrpl.org/docs/concepts/consensus-protocol — UNL and 20%/80% thresholds (checked 2026-12-02)
- https://xrpl.org/docs/concepts/transactions/transaction-cost — fees (checked 2026-12-02)
- https://xrpl.org/docs/concepts/payment-types/escrow — escrow (checked 2026-12-02)
- https://xrpl.org/docs/concepts/payment-types/payment-channels — channels (checked 2026-12-02)
- https://xrpl.org/docs/concepts/payment-types/checks — checks (checked 2026-12-02)
- https://xrpl.org/docs/concepts/tokens/decentralized-exchange/automated-market-makers — AMM (checked 2026-12-02)
- https://xrpl.org/docs/concepts/tokens/nfts — NFTs (checked 2026-12-02)
- https://xrpl.org/docs/concepts/accounts/multi-signing — multi-signing (checked 2026-12-02)
- Live RPC `server_info` on https://xrplcluster.com/ and https://s.altnet.rippletest.net:51234/ (2026-12-02)
- Live RPC `server_state` and `fee` on https://xrplcluster.com/ (2026-12-02)
- Blocked/unusable: trust lines, tickets and transaction-results pages returned no readable text; not worked around. GitHub API hit rate limit; raw.githubusercontent.com used instead.
