# XRPL amendments and standards

last checked: 2026-12-05

## Summary

1. Mainnet (build 3.4.1) has 98 enabled amendments. Testnet (build 3.5.0-rc6) has 40. [VERIFIED: rpc feature and ledger_entry Amendments object, xrplcluster.com and s.altnet.rippletest.net, 2026-12-02 and 2026-12-05; both unchanged]
2. Neither network has any amendment in majority or vetoed state. Pending votes are not visible. [VERIFIED: rpc ledger_entry Majorities = null, both nets, 2026-12-02 and 2026-12-05]
3. Credentials, Permissioned Domains, Permissioned DEX, Batch, Token Escrow, DynamicNFT, MPTokens V1, DID, Price Oracle, AMM, AMMClawback and DeepFreeze are enabled on mainnet and on testnet. Clawback is enabled on mainnet. Testnet's `feature` RPC shows it off, but Clawback is a retired amendment, which rippled does not gate in code (see Changes). [VERIFIED: rpc feature, 2026-12-05; rippled Feature.cpp at tag 3.5.0]
4. Vaults (XLS-65), Lending (XLS-66), XChain Bridge, Smart Escrows (XLS-100) and Smart Contracts (XLS-101) are not enabled on either net. XLS-65, XLS-66, XLS-100, XLS-101 are Draft. [VERIFIED: rpc feature; XRPL-Standards READMEs, 2026-12-02]
5. Testnet is a pre-release build with a short amendment list. Treat testnet flags as build-specific. [VERIFIED: rpc server_info build_version, 2026-12-02]
6. rippled 3.5.0 is the latest GitHub release (published 2026-12-04). The two nodes checked on 2026-12-05 still report 3.4.1 (mainnet) and 3.5.0-rc6 (testnet). [VERIFIED: GitHub release page; server_info on both nodes, 2026-12-05]

## Changes since last check (2026-12-05)

| Item                                        | Was (2026-12-02)                                           | Now (2026-12-05)                                                                                                                                                               | Source                                                                                                                                                                                                                 |
| ------------------------------------------- | ---------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Latest rippled release                      | 3.4.1 on mainnet, 3.5.0-rc6 on testnet; 3.5.0 not yet seen | 3.5.0 published 2026-12-04, marked Latest; nodes still on 3.4.1 and 3.5.0-rc6                                                                                                  | [github.com/XRPLF/rippled/releases/tag/3.5.0](https://github.com/XRPLF/rippled/releases/tag/3.5.0)                                                                                                                     |
| XChainBridge VoteBehavior in features.macro | 3.4.1 recorded as `Obsolete` (wrong)                       | 3.4.1 `DefaultNo`; 3.5.0 `Obsolete`                                                                                                                                            | [3.4.1](https://raw.githubusercontent.com/XRPLF/rippled/3.4.1/include/xrpl/protocol/detail/features.macro), [3.5.0](https://raw.githubusercontent.com/XRPLF/rippled/3.5.0/include/xrpl/protocol/detail/features.macro) |
| AMMClawback on testnet                      | not checked                                                | enabled (`feature`)                                                                                                                                                            | [rpc feature, s.altnet.rippletest.net:51234](https://s.altnet.rippletest.net:51234/)                                                                                                                                   |
| Clawback on testnet                         | RPC `enabled=false` read as "not available"                | still RPC `enabled=false`; Feature.cpp says retired amendments have no code gated on them, so the flag does not block Clawback. A Clawback transaction on testnet was not run. | [Feature.cpp 3.5.0](https://raw.githubusercontent.com/XRPLF/rippled/3.5.0/src/libxrpl/protocol/Feature.cpp), lines 380-386                                                                                             |
| Amendments added to features.macro in 3.5.0 | not listed                                                 | Cosign, SmartEscrow, LendingProtocolV1_2, ConfidentialMPTKeyRotation: all `Supported::No`, `DefaultNo`. `fixCleanup3_5_0`: `Supported::Yes`, `DefaultNo`. `AMMv1_1`: retired.  | [3.5.0 features.macro](https://raw.githubusercontent.com/XRPLF/rippled/3.5.0/include/xrpl/protocol/detail/features.macro)                                                                                              |
| In-development list on xrpl.org             | statuses loaded by script, names not recorded              | "Amendments in Development" names: ConfidentialMPTKeyRotation, Cosign, InvariantsV1_1, LendingProtocolV1_2, MPTokensV2, XLS-82, SmartEscrow                                    | [xrpl.org known amendments, fetched 2026-12-05](https://xrpl.org/resources/known-amendments)                                                                                                                           |
| Enabled counts, majorities, blocked flag    | 98 / 40, Majorities null, not blocked                      | unchanged                                                                                                                                                                      | rpc feature and ledger_entry, 2026-12-05                                                                                                                                                                               |
| Standards table (22 rows)                   | as listed below                                            | unchanged; no README status changed                                                                                                                                            | [XRPL-Standards READMEs](https://github.com/XRPLF/XRPL-Standards), fetched 2026-12-05                                                                                                                                  |

## Method

- Source of truth for live status: `feature` RPC and `ledger_entry` on the Amendments object. Both nets queried 2026-12-02 (UTC, ~05:53Z).
- Mainnet: `https://xrplcluster.com/`, validated ledger 108709439, build 3.4.1, network_id 0. Re-queried 2026-12-05: same build and method, validated ledger 108782708.
- Testnet: `https://s.altnet.rippletest.net:51234/`, validated ledger 160181, build 3.5.0-rc6, network_id 1. Re-queried 2026-12-05: build still 3.5.0-rc6, validated ledger about 246700.
- Hash-to-name mapping: all 98 mainnet and all 40 testnet Amendments entries map to a `feature` name. No unknown hashes.
- Source code: `rippled` `include/xrpl/protocol/detail/features.macro` at tag 3.4.1 and on `develop`. The 3.5.0-rc6 tag returned 404, so testnet code could not be checked directly, and it still returns 404 on 2026-12-05. [UNVERIFIED for testnet build code]
- Standards: `XRPLF/XRPL-Standards` READMEs on `master`, fetched 2026-12-02.
- Blocked: `api.github.com` returned 403. Not used. Raw GitHub and the GitHub HTML pages were used instead.

## Live status: amendments

Status key: enabled = in Amendments object and `feature` enabled=true. off = not enabled.

| Amendment                | What it does                                        | Mainnet 3.4.1               | Testnet 3.5.0-rc6                   | Source                                                                                               |
| ------------------------ | --------------------------------------------------- | --------------------------- | ----------------------------------- | ---------------------------------------------------------------------------------------------------- |
| Credentials              | Issuer-signed attestations on ledger                | enabled                     | enabled                             | [VERIFIED: rpc feature; features.macro 3.4.1 Supported::Yes]                                         |
| PermissionedDomains      | Domain membership for permissioned DEX              | enabled                     | enabled                             | [VERIFIED: rpc feature; features.macro 3.4.1]                                                        |
| PermissionedDEX          | Order book restricted to domain members             | enabled                     | enabled                             | [VERIFIED: rpc feature; features.macro 3.4.1]                                                        |
| BatchV1_1                | Atomic batch transactions                           | enabled                     | enabled                             | [VERIFIED: rpc feature; features.macro 3.4.1]                                                        |
| PermissionDelegationV1_1 | Delegate transaction permissions to another account | enabled                     | enabled                             | [VERIFIED: rpc feature; features.macro 3.4.1]                                                        |
| TokenEscrow              | Escrow for IOUs and MPTs                            | enabled                     | enabled                             | [VERIFIED: rpc feature; features.macro 3.4.1]                                                        |
| DynamicNFT               | Mutable NFT URI                                     | enabled                     | enabled                             | [VERIFIED: rpc feature; features.macro 3.4.1]                                                        |
| MPTokensV1               | Multi-purpose tokens                                | enabled                     | enabled                             | [VERIFIED: rpc feature; features.macro 3.4.1]                                                        |
| DID                      | On-ledger decentralized identifier                  | enabled                     | enabled                             | [VERIFIED: rpc feature; features.macro 3.4.1]                                                        |
| PriceOracle              | On-ledger price oracle objects                      | enabled                     | enabled                             | [VERIFIED: rpc feature; features.macro 3.4.1]                                                        |
| AMM                      | Automated market maker                              | enabled                     | enabled                             | [VERIFIED: rpc feature; features.macro 3.4.1]                                                        |
| Clawback                 | Issuer clawback on trust lines                      | enabled                     | **off** (RPC; retired, see Changes) | [VERIFIED: rpc feature; features.macro 3.4.1 XRPL_RETIRE_FEATURE(Clawback)]                          |
| AMMClawback              | Clawback from AMM pools                             | enabled                     | enabled                             | [VERIFIED: rpc feature, 2026-12-05; features.macro 3.4.1 Supported::Yes]                             |
| DeepFreeze               | Deep freeze of trust lines                          | enabled                     | enabled                             | [VERIFIED: rpc feature; features.macro 3.4.1]                                                        |
| XRPFees                  | Fee and reserve changes                             | enabled                     | enabled                             | [VERIFIED: rpc feature]                                                                              |
| fixAMMv1_3               | AMM fix                                             | enabled                     | enabled                             | [VERIFIED: rpc feature]                                                                              |
| XChainBridge             | Cross-chain bridge                                  | off                         | off                                 | [VERIFIED: rpc feature; features.macro 3.4.1 DefaultNo (earlier note said Obsolete), 3.5.0 Obsolete] |
| SingleAssetVault         | Vaults (XLS-65)                                     | off                         | off                                 | [VERIFIED: rpc feature; features.macro develop Supported::Yes]                                       |
| LendingProtocol          | Lending (XLS-66)                                    | off                         | off                                 | [VERIFIED: rpc feature; features.macro 3.4.1 Supported::Yes]                                         |
| LendingProtocolV1_1      | Lending follow-up                                   | off                         | off                                 | [VERIFIED: rpc feature]                                                                              |
| DynamicMPT               | Dynamic MPT (XLS-94)                                | off                         | off                                 | [VERIFIED: rpc feature; features.macro 3.4.1 Supported::Yes]                                         |
| ConfidentialTransfer     | Confidential MPT transfers (XLS-96)                 | off                         | off                                 | [VERIFIED: rpc feature; features.macro 3.4.1 Supported::Yes]                                         |
| Sponsor                  | Sponsored fees and reserves (XLS-68)                | off                         | off                                 | [VERIFIED: rpc feature; features.macro 3.4.1 Supported::Yes]                                         |
| SmartEscrow              | Smart escrows (XLS-100)                             | not in 3.4.1 features.macro | not checked                         | [VERIFIED: features.macro develop Supported::No]                                                     |

Notes:

- The `feature` RPC reports `supported=true` for every feature it lists on both nets.
- Testnet `feature` reports many long-standing features as `enabled=false` (e.g. Escrow, Checks), and its Amendments object has 40 entries against 98 on mainnet. The features still work there: an `EscrowCreate` on testnet, `CB9A98B4549ADCF45809B7401908B1D259A01A2596ADDEE482FE10246A9FF7E6`, and an `EscrowCancel`, `7A7A10C78B5FAD4B4795741B24AB2B45E46C7CB42CFC25135F5317E4686856EC`, both ended `tesSUCCESS`. [VERIFIED: rpc account_tx on testnet, 2026-12-02] So `enabled=false` on testnet does not mean "unavailable" for these older features. The likely reason is that they are retired amendments, whose code is always on and which a reset network never records. [UNVERIFIED]
- `fixNFTokenRemint` is enabled on mainnet and off on testnet. [VERIFIED: rpc feature]
- `fixCleanup3_5_0` (in features.macro from 3.5.0) is on testnet's `feature` list as supported with enabled=false, and it is absent on mainnet. [VERIFIED: rpc feature, 2026-12-05; features.macro 3.5.0]

## Pending and voting status

| Item                      | Status           | Source                                                     |
| ------------------------- | ---------------- | ---------------------------------------------------------- |
| Any amendment in majority | none, both nets  | [VERIFIED: rpc ledger_entry Majorities = null, 2026-12-02] |
| Any amendment vetoed      | none visible     | [VERIFIED: rpc feature, no vetoed flag set]                |
| amendment_blocked         | false, both nets | [VERIFIED: rpc ledger_entry, 2026-12-02]                   |

The `feature` RPC does not show pending votes. Only the Majorities field would. It was null on both nets, so no vote was in progress at ledger time.

## Standards (XLS)

Status is from the README `Status:` field on `master`. Links point to `github.com/XRPLF/XRPL-Standards`.

| XLS     | Topic                                                                           | Status | Mainnet link                                                            | Source                                |
| ------- | ------------------------------------------------------------------------------- | ------ | ----------------------------------------------------------------------- | ------------------------------------- |
| XLS-26  | IOU token metadata (xrp-ledger.toml is documented on xrpl.org, not in this XLS) | Draft  | github.com/XRPLF/XRPL-Standards/tree/master/XLS-0026-iou-token-metadata | [VERIFIED: README fetched 2026-12-02] |
| XLS-33  | Multi-purpose tokens                                                            | Final  | .../XLS-0033-multi-purpose-tokens                                       | [VERIFIED: README]                    |
| XLS-40  | Decentralized identity (DID)                                                    | Final  | .../XLS-0040-decentralized-identity                                     | [VERIFIED: README]                    |
| XLS-46  | Dynamic NFTs                                                                    | Final  | .../XLS-0046-dynamic-non-fungible-tokens                                | [VERIFIED: README]                    |
| XLS-47  | Price oracles                                                                   | Final  | .../XLS-0047-PriceOracles                                               | [VERIFIED: README]                    |
| XLS-56  | Batch                                                                           | Final  | .../XLS-0056-batch                                                      | [VERIFIED: README]                    |
| XLS-65  | Single asset vault                                                              | Draft  | .../XLS-0065-single-asset-vault                                         | [VERIFIED: README]                    |
| XLS-66  | Lending protocol                                                                | Draft  | .../XLS-0066-lending-protocol                                           | [VERIFIED: README]                    |
| XLS-70  | Credentials                                                                     | Final  | .../XLS-0070-credentials                                                | [VERIFIED: README]                    |
| XLS-75  | Permission delegation                                                           | Final  | .../XLS-0075-permission-delegation                                      | [VERIFIED: README]                    |
| XLS-80  | Permissioned domains                                                            | Final  | .../XLS-0080-permissioned-domains                                       | [VERIFIED: README]                    |
| XLS-81  | Permissioned DEX                                                                | Final  | .../XLS-0081-permissioned-dex                                           | [VERIFIED: README]                    |
| XLS-85  | Token escrow                                                                    | Final  | .../XLS-0085-token-escrow                                               | [VERIFIED: README]                    |
| XLS-100 | Smart escrows                                                                   | Draft  | .../XLS-0100-smart-escrows                                              | [VERIFIED: README]                    |
| XLS-101 | Smart contracts                                                                 | Draft  | .../XLS-0101-smart-contracts                                            | [VERIFIED: README]                    |
| XLS-102 | WASM VM                                                                         | Draft  | .../XLS-0102-wasm-vm                                                    | [VERIFIED: README]                    |
| XLS-38  | Cross-chain bridge                                                              | Final  | .../XLS-0038-cross-chain-bridge                                         | [VERIFIED: README]                    |
| XLS-39  | Clawback                                                                        | Final  | .../XLS-0039-clawback                                                   | [VERIFIED: README]                    |
| XLS-73  | AMM clawback                                                                    | Draft  | .../XLS-0073-amm-clawback                                               | [VERIFIED: README]                    |
| XLS-77  | Deep freeze                                                                     | Final  | .../XLS-0077-deep-freeze                                                | [VERIFIED: README]                    |
| XLS-82  | MPT DEX                                                                         | Draft  | .../XLS-0082-mpt-dex                                                    | [VERIFIED: README]                    |
| XLS-94  | Dynamic MPT                                                                     | Final  | .../XLS-0094-dynamic-MPT                                                | [VERIFIED: README]                    |

Standard status is not the same as live status. A Final XLS can still be off on both nets (e.g. XLS-38 vs XChainBridge off).

- Re-check 2026-12-05: all 22 rows of the table are unchanged. Not in the table: XLS-68 Sponsored Fees and Reserves (Final; the Sponsor amendment is off on both nets), XLS-103 On-Chain Cosigner (Draft; mapping to the Cosign amendment [UNVERIFIED]), XLS-86 Firewall (Draft).

## Open questions

1. Testnet build 3.5.0-rc6 source: tag returned 404 on 2026-12-02 and 2026-12-05. Which commit is it built from? [UNVERIFIED]
2. Is "retired amendment" the reason testnet shows Escrow and Checks as `enabled=false` while they work? Confirm in the rippled source (the retired list in `Feature.cpp`). [UNVERIFIED]
3. SmartEscrow amendment ID on xrpl.org known-amendments page: parsed as retired, but the entry is not confirmed. [UNVERIFIED]
4. Clawback on testnet: the RPC flag is off, but the amendment is retired and not gated in code. Whether a Clawback transaction succeeds on testnet was not tested. [UNVERIFIED]
5. XLS-26 is an IOU metadata Draft. The xrp-ledger.toml spec on xrpl.org was not checked against this XLS. [UNVERIFIED]

## Sources

- rpc feature, mainnet `https://xrplcluster.com/`, 2026-12-02, build 3.4.1, ledger 108709439
- rpc feature, testnet `https://s.altnet.rippletest.net:51234/`, 2026-12-02, build 3.5.0-rc6, ledger 160181
- rpc ledger_entry Amendments `7DB0788C020F02780A673DC74757F23823FA3014C1866E72CC4CD8B226CD6EF4`, both nets, 2026-12-02
- rippled features.macro, tag 3.4.1: `https://raw.githubusercontent.com/XRPLF/rippled/3.4.1/include/xrpl/protocol/detail/features.macro`
- rippled features.macro, develop: `https://raw.githubusercontent.com/XRPLF/rippled/develop/include/xrpl/protocol/detail/features.macro`
- xrpl.org known amendments: `https://xrpl.org/resources/known-amendments` (status column is client-rendered and shows "Loading...", so only IDs and default-vote fields were used)
- XRPL-Standards: `https://github.com/XRPLF/XRPL-Standards` (READMEs via raw.githubusercontent.com, 2026-12-02)
- rpc feature, ledger_entry Amendments and server_info, `https://xrplcluster.com/` and `https://s.altnet.rippletest.net:51234/`, 2026-12-05
- rippled release 3.5.0, `https://github.com/XRPLF/rippled/releases/tag/3.5.0` (published 2026-12-04, Latest)
- rippled features.macro, tag 3.5.0: `https://raw.githubusercontent.com/XRPLF/rippled/3.5.0/include/xrpl/protocol/detail/features.macro`
- rippled Feature.cpp, tag 3.5.0: `https://raw.githubusercontent.com/XRPLF/rippled/3.5.0/src/libxrpl/protocol/Feature.cpp`
- xrpl.org known amendments, fetched 2026-12-05: `https://xrpl.org/resources/known-amendments`
- XRPL-Standards READMEs, fetched 2026-12-05 (for example `https://raw.githubusercontent.com/XRPLF/XRPL-Standards/master/XLS-0103-onchain-cosigner/README.md`)
