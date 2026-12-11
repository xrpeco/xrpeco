# Decisions: what xrp.eco relies on

last checked: 2026-12-05

## Summary

1. xrp.eco relies only on features that are live on mainnet today. Nothing it ships waits for a pending amendment. [VERIFIED: xrpl-amendments-and-standards.md]
2. On testnet, older features (Escrow, Checks) show `enabled=false` in `feature` but still work. A health check on `feature` must not treat that as a failure. [VERIFIED: xrpl-amendments-and-standards.md, notes]
3. The RLUSD issuer can claw back and freeze, on mainnet and on testnet. Relief money held in RLUSD is therefore never beyond the issuer's reach. Clawback on testnet is a retired amendment: its `feature` flag is off, but rippled gates no code on retired amendments, so the issuer flag decides. [VERIFIED: xrp-asset.md §5.2; testnet RPC below; rippled Feature.cpp tag 3.5.0 lines 380-386]
4. Reserves are 1 XRP + 0.2 XRP per object on both networks. The app hard-codes them and watches for a change. [VERIFIED: xrpl-core.md]
5. Xahau Hooks and Evernode are not used. They are candidates for logic that should not sit with one operator, not replacements. [VERIFIED: xahau.md, evernode.md]

## Changes since last check (2026-12-09)

- Issuer flags unchanged: mainnet `rMxCKbEDwqr76QuheSUMdEGf4B9xJ8m5De` 0x819A0000 (xrplcluster.com, ledger 108852111), testnet 0xC19A0000 (ledger 326824). [VERIFIED: `account_info`, 2026-12-09]
- Amendments object: 98 entries on mainnet (rippled 3.4.1), 40 on testnet (3.5.0-rc6), no Majorities. Reserves 1 XRP + 0.2 XRP on both. [VERIFIED: `ledger_entry` Amendments, `server_info`, 2026-12-09]
- Correction to Summary 3: an issuer cannot claw back RLUSD while it sits in an active token escrow. Clawback works only after the escrow is finished or cancelled. A global or individual freeze does not block `EscrowFinish`; a deep freeze on the destination does (`tecFROZEN`). `EscrowCancel` succeeds under every freeze. This answers Open question 1. [VERIFIED: https://github.com/XRPLF/XRPL-Standards/blob/master/XLS-0085-token-escrow/README.md, EscrowFinish failure 6, "Global/Individual Freeze", EscrowCancel "Source Account is Frozen", Clawback note; read 2026-12-09]
- Correction to "Features we rely on": `src/campaign/registry.ts` and `src/relief/receipt.ts` no longer exist. Relief escrows no longer mint DynamicNFT receipts; DynamicNFT is used only by `src/xrpl/hankoNft.ts`. Credentials are used in `src/xrpl/voucher.ts` and `src/xrpl/issuers.ts`. [VERIFIED: workspace, 2026-12-09]
- Correction to risk 3: `crons/_registry.ts` and the box credential `ECO_HAKO` no longer exist, so the last sentence of its test no longer applies. After a reset, `openDemoAccounts` (`src/demo/ops.ts`) with `RELIEF_DEMO_SEED` still opens the demo accounts. [VERIFIED: workspace, 2026-12-09]

## Changes since last check (2026-12-05)

- The issuer flags are unchanged on 2026-12-05: mainnet 0x819A0000, testnet 0xC19A0000.
- Every amendment in "Features we rely on" is still enabled on both nets (`feature`, 2026-12-05). AMMClawback is enabled on testnet too.
- Every "Where in the code" path in the table exists in the workspace (checked 2026-12-05).
- rippled 3.5.0 (released 2026-12-04) adds Cosign, SmartEscrow, LendingProtocolV1_2 and ConfidentialMPTKeyRotation to features.macro, all `Supported::No`. None is live on either net, and xrp.eco uses none of them.

xrp.eco in one line: a disaster-relief app on the XRP Ledger testnet, with donation boxes, relief escrows that expire back to donors, credentials for eligibility and residence, and offline payments.

## Features we rely on

| Feature                                                                         | Amendment                  | Mainnet | Testnet                       | Where in the code                                                                           |
| ------------------------------------------------------------------------------- | -------------------------- | ------- | ----------------------------- | ------------------------------------------------------------------------------------------- |
| Credentials (XLS-70)                                                            | `Credentials`              | live    | live                          | `src/xrpl/voucher.ts`, `src/xrpl/issuers.ts`, `src/campaign/registry.ts`                    |
| Batch (XLS-56)                                                                  | `BatchV1_1`                | live    | live                          | `src/xrpl/batch.ts`                                                                         |
| Token escrow (XLS-85)                                                           | `TokenEscrow`              | live    | live                          | `src/relief/engine.ts`                                                                      |
| Dynamic NFT (XLS-46)                                                            | `DynamicNFT`               | live    | live                          | `src/relief/receipt.ts`, `src/xrpl/hankoNft.ts`                                             |
| MPT (XLS-33)                                                                    | `MPTokensV1`               | live    | live                          | `src/xrpl/voucher.ts`                                                                       |
| Delegation (XLS-75)                                                             | `PermissionDelegationV1_1` | live    | live                          | `src/xrpl/delegate.ts`                                                                      |
| DID (XLS-40)                                                                    | `DID`                      | live    | live                          | `src/xrpl/did.ts`                                                                           |
| Escrow, Checks, payment channels, tickets, multi-signing, deposit authorization | older amendments           | live    | works (shown `enabled=false`) | `src/xrpl/escrow.ts`, `src/campaign/bonus.ts`, `src/xrpl/paychan.ts`, `src/xrpl/offline.ts` |

Status sources: [VERIFIED: xrpl-amendments-and-standards.md, live `feature` on both networks, 2026-12-02]. The app reads the same list at run time: `REQUIRED_AMENDMENTS` in `src/xrpl/ledgerRules.ts`, reported by `/api/health` as `amendment_missing:<name>`.

## What breaks if a pending one does not activate

Nothing that ships. These ideas would wait on features that are not live:

| Idea                                                                                     | Needs                       | Status             | If it never activates                                    |
| ---------------------------------------------------------------------------------------- | --------------------------- | ------------------ | -------------------------------------------------------- |
| Release a relief escrow from an on-ledger damage rule, without a server-held fulfillment | Smart escrows (XLS-100)     | Draft, not enabled | Keep the server-held condition and the 2-of-3 co-signers |
| Pool donor money in one vault with shares                                                | Single asset vault (XLS-65) | Draft, not enabled | Keep one escrow per donor layer                          |
| Lend to rebuilding households                                                            | Lending (XLS-66)            | Draft, not enabled | Out of scope                                             |

[VERIFIED: xrpl-amendments-and-standards.md, XLS table]

Permissioned domains (XLS-80) are live but unused. They could replace the per-household DepositPreauth with one domain per disaster. [VERIFIED: xrpl-amendments-and-standards.md]

## The three biggest risks, and how to test each on testnet

### 1. The RLUSD issuer can claw back or freeze relief money

The mainnet issuer has `lsfAllowTrustLineClawback` set and has not set `lsfNoFreeze`. [VERIFIED: xrp-asset.md §5.2] The testnet issuer xrp.eco uses, `rpcFL7MzZvGYFCihoUx9nrhhgAp4nSDdvG`, has the same: flags `0xC19A0000`, clawback on, NoFreeze off. [VERIFIED: testnet `account_info`, ledger 160459, 2026-12-02; flags unchanged on 2026-12-05]

Test: issue our own token on testnet with clawback allowed, lock it in a token escrow to a test household, then (a) freeze the household's line and (b) claw back. Record whether `EscrowFinish` and `EscrowCancel` still succeed after each. Write the result in `docs/security.md` next to the RLUSD issuer row.

### 2. A reserve or fee vote changes the numbers the app shows

Reserves are constants in `src/xrpl/account.ts` (`BASE_RESERVE_DROPS`, `OWNER_RESERVE_DROPS`). Validators change them by `SetFee` vote. [VERIFIED: xrpl-core.md, reserves]

Test: `src/ops/__tests__/healthReport.test.ts` checks that a changed reserve degrades `/api/health` with `reserve_changed`. On the live testnet, read `/api/health` and confirm `warnings` is empty.

### 3. Testnet resets, or reports features differently

A testnet reset wipes accounts, credentials and escrows. The testnet `feature` list differs from mainnet (40 against 98 enabled). [VERIFIED: xrpl-amendments-and-standards.md]

Test: run the demo account opener (`openDemoAccounts`, `src/demo/ops.ts`) with a fresh `RELIEF_DEMO_SEED` against testnet, then one relief round on `/relief`. After a reset, the registry sync (`crons/_registry.ts`) must issue every box's `ECO_HAKO` again with no manual step.

## Open questions

1. Does a frozen trust line block `EscrowFinish` of a token escrow, or only new payments? Not read in the source. [UNVERIFIED]
2. Which testnet features are retired amendments, and so always on? [UNVERIFIED]
3. Would one permissioned domain per disaster cost less in reserves than one DepositPreauth per household? [UNVERIFIED]

## Sources

- research/xrpl-core.md, research/xrpl-amendments-and-standards.md, research/xrp-asset.md, research/xahau.md, research/evernode.md (each with its own sources).
- Testnet JSON-RPC `https://s.altnet.rippletest.net:51234/`: `account_info` for `rpcFL7MzZvGYFCihoUx9nrhhgAp4nSDdvG`, ledger 160459, 2026-12-02.
- 2026-12-05: testnet `account_info` for `rpcFL7MzZvGYFCihoUx9nrhhgAp4nSDdvG` (flags unchanged), `feature` on both nets, and rippled `Feature.cpp` at tag 3.5.0.
