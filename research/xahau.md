# Xahau: Hooks, Import, Balance Rewards, Governance, URITokens

last checked: 2026-12-05

## Summary

1. Xahau is a fork-lineage sibling of XRPL. It inherits XRPL consensus and most transaction types. [VERIFIED: https://github.com/Xahau/xahaud]
2. Hooks are WASM modules on accounts. They can accept, reject (rollback), keep small state, and emit new transactions. [VERIFIED: https://xahau.network/docs/hooks/concepts/introduction/]
3. Hooks are enabled on Xahau mainnet. Named Hooks, HookOnV2_1 and HooksUpdate2 are not enabled. [VERIFIED: live RPC `feature`, 2026-12-02]
4. Balance Rewards, URITokens and Import are live on mainnet (live RPC `feature`, 2026-12-05). The Governance Game is not an entry in the `feature` list, so its live status is [UNVERIFIED] (see Changes).
5. The roadmap and the live RPC disagree on several amendments. Treat roadmap status as stale until resolved. [VERIFIED: roadmap, 2026-10-14; RPC, 2026-12-02]

## Changes since last check (2026-12-05)

- Live `feature` on Xahau mainnet, 2026-12-05 (build 2026.10.13-release+4119, network 21337, unchanged): Hooks, Import, URIToken, BalanceRewards, Remit, Cron and ExpandedSignerList are enabled. HooksUpdate2, NamedHooks and HookOnV2_1 are `enabled=false`. The same as 2026-12-02.
- Governance Game: the 2026-12-02 note called it live from the `feature` RPC. No feature in the list is named for it. The docs page https://xahau.network/docs/features/governance-game/ exists, and the Genesis account (`rHb9CJAWyB4rj91VRWn96DkukG4bwdtyTh`) holds one Hook object with two hook slots (`account_objects`, 2026-12-05). Live status: [UNVERIFIED].
- Export: the roadmap milestone was "Q3–Q4 2026" on 2026-10-14. The roadmap page fetched 2026-12-05 shows it as "Q1 2027, Feature · in development". Not live.
- The roadmap also lists "JavaScript runtime for Hooks" as in alpha development, Q2 2026. Not checked further.

## 1. Relation to XRPL

| Topic       | Xahau                                                                                              | XRPL                |
| ----------- | -------------------------------------------------------------------------------------------------- | ------------------- |
| Codebase    | Separate C++ repo, ISC licensed, default branch `dev`. [VERIFIED: https://github.com/Xahau/xahaud] | rippled             |
| Consensus   | Inherits XRPL BFT consensus; most xrpl.org validator docs apply. [VERIFIED: xahaud README]         | XRPL BFT            |
| Gas         | XAH, burned on fees. [VERIFIED: xahaud README]                                                     | XRP, burned on fees |
| Smart logic | Hooks (WASM), on-account. [VERIFIED: docs]                                                         | No native hooks     |
| Extra types | Import, Remit, ClaimReward, URIToken, GenesisMint, Cron. [VERIFIED: docs transaction types]        | Subset              |

## 2. Hooks

### What they can do

| Capability            | Detail                                                                                     | Source                                    |
| --------------------- | ------------------------------------------------------------------------------------------ | ----------------------------------------- |
| Run before/after a tx | Runs on the account it is set on.                                                          | [VERIFIED: introduction]                  |
| Accept or reject      | `accept`, `rollback`. Strong TSH may roll back the whole tx.                               | [VERIFIED: weak-and-strong]               |
| Keep state            | 32-byte keys; values max 256 bytes "at time of writing", set by validator voting.          | [VERIFIED: state-management]              |
| Emit txs              | Build a tx, call `emit`. Emitted txs apply in the next ledger. Must follow emission rules. | [VERIFIED: emitted-transactions]          |
| Read originating tx   | `otxn_field`, `otxn_type`, `otxn_id`, etc.                                                 | [VERIFIED: function list, hook-fees page] |

### What they cannot do

- Change ledger state without a tx. Every change must come from an applied tx (the emit path is the only extra route). [VERIFIED: emitted-transactions background]
- Rewrite another account's state unless granted. HookGrants allow foreign state writes; docs warn this can enable theft. [VERIFIED: grants]
- Run unbounded code. Fees scale with worst-case WASM instructions. [VERIFIED: hook-fees]

### Host function groups (from docs)

`state`, `state_set`, `state_foreign`, `state_foreign_set`, `emit`, `etxn_*`, `prepare`, `otxn_field`, `otxn_param`, `otxn_type`, `hook_account`, `hook_param`, `hook_again`, `hook_skip`, `slot_*`, `ledger_last_time`, `ledger_seq`, `util_accid`, `util_keylet`, `util_sha512h`, `util_verify`, `float_*`, `sto_*`, `trace`, `accept`, `rollback`. [VERIFIED: https://xahau.network/docs/hooks/concepts/hook-fees/ function index]

### Fees

| Item             | Rate                                                               | Source                      |
| ---------------- | ------------------------------------------------------------------ | --------------------------- |
| SetHook create   | 500 drops per byte of WASM (1 KiB = 0.5 XAH)                       | [VERIFIED: hook-fees]       |
| Strong execution | 1 drop per worst-case WASM instruction, paid by the originating tx | [VERIFIED: hook-fees]       |
| Weak execution   | Paid by the TSH via Collect Call (`asfTshCollect` flag)            | [VERIFIED: weak-and-strong] |

### Weak vs strong

- Strong TSH: originating tx pays execution; TSH may rollback the whole tx.
- Weak TSH: TSH pays its own execution; cannot rollback the whole tx; can still change its own state. [VERIFIED: weak-and-strong]

## 3. Import and burn-to-mint from XRPL

- Import is a live transaction type and a mainnet amendment (`Import` enabled=true). [VERIFIED: live RPC `feature`, 2026-12-02]
- The docs page for Import/B2M at the path I tried returned 404. Mechanics (proof, ledger sequence, burn on XRPL) are **[UNVERIFIED]** in this file.
- Export (Xahau hook asks XRPL-bound tx via MultiSign, letting hooks control XRPL accounts) is "in development". Roadmap quarter: Q3–Q4 2026 on 2026-10-14; Q1 2027 on 2026-12-05. **Not live.** [VERIFIED: https://xahau.network/roadmap/, fetched 2026-12-05]

## 4. Balance Rewards

- Live. Amendment `BalanceRewards` enabled=true. [VERIFIED: live RPC `feature`, 2026-12-02]
- Native code plus a Genesis Account reward hook. [VERIFIED: balance-rewards docs]
- Claim with `ClaimReward`. Opt-out by setting Flags to 1. [VERIFIED: balance-rewards docs]
- Rate: xahaud README says 4% per annum. **[UNVERIFIED]**; the docs page fetched did not confirm the figure.

## 5. Governance Game

- Up to 400 stakeholders. A "Layer 1" table has 20 seats. [VERIFIED: https://xahau.network/docs/features/governance-game/]
- Votes on three topic types: seat, hook, reward.
- Runs through the Governance Hook on the Genesis Account.

## 6. URITokens

- Live. Amendment `URIToken` enabled=true. [VERIFIED: live RPC `feature`]
- First-class on-ledger object. Identified by hash of issuer + URI.
- One object per URI per account. Reserve locked per owner. Issuer may set a burnable flag. [VERIFIED: uritoken docs]

## 7. Amendments

### Live on mainnet (RPC enabled=true, 2026-12-02)

| Amendment                                                                     | Enabled | Note                                                                    |
| ----------------------------------------------------------------------------- | ------- | ----------------------------------------------------------------------- |
| Hooks, HooksUpdate1, HookCanEmit, HookAPISerializedType240, ExtendedHookState | yes     | [VERIFIED: RPC]                                                         |
| Import, URIToken, ZeroB2M, Remit, Cron, Remarks, Touch, XahauGenesis          | yes     | [VERIFIED: RPC]                                                         |
| BalanceRewards, PriceOracle, RNG, IOURewardClaim                              | yes     | [VERIFIED: RPC]                                                         |
| PWALoader, OnChainManifests                                                   | yes     | [VERIFIED: RPC]. Roadmap still says "ready for amendment". Discrepancy. |
| DeepFreeze, Clawback, Checks, Flow, many `fix*`                               | yes     | [VERIFIED: RPC]                                                         |

### Not enabled on mainnet (RPC enabled=false, 2026-12-02)

| Amendment                                                                                            | Roadmap status                   | Note                                                                                          |
| ---------------------------------------------------------------------------------------------------- | -------------------------------- | --------------------------------------------------------------------------------------------- |
| NamedHooks                                                                                           | ready for amendment (Q4 2026)    | [VERIFIED: RPC false; roadmap]                                                                |
| HookOnV2_1                                                                                           | ready for amendment (Q2–Q4 2026) | [VERIFIED: RPC false; roadmap]                                                                |
| HooksUpdate2                                                                                         | not on roadmap                   | [VERIFIED: RPC false]                                                                         |
| MultiSign, Escrow, PayChan, NFTokensV1, DeletableAccounts, TickSize, SortedDirectories, TrustSetAuth | not on roadmap                   | [VERIFIED: RPC false]. Caveat: RPC shows false only; retired and never-enabled look the same. |

### Pending / planned (roadmap, 2026-10-14)

| Item                  | Status         | Timing            | Source              |
| --------------------- | -------------- | ----------------- | ------------------- |
| JSHooks               | alpha dev      | Q2 2026 →         | [VERIFIED: roadmap] |
| Export                | in development | Q3–Q4 2026        | [VERIFIED: roadmap] |
| USD stablecoin        | rollout        | Q2 2026 → Q1 2027 | [VERIFIED: roadmap] |
| GBP stablecoin        | rollout        | Q3 2026 → Q1 2027 | [VERIFIED: roadmap] |
| NGO donation platform | rollout        | Q4 2026 →         | [VERIFIED: roadmap] |

### Proposed (open PRs on xahaud, page 1, read 2026-12-02)

Open PRs are proposed code, not live.

| PR        | Title (short)                                            | Opened     | Author       | Type                                  |
| --------- | -------------------------------------------------------- | ---------- | ------------ | ------------------------------------- |
| #975      | Raise serialized nesting depth for subledger metadata    | 2026-12-02 | shortthefomo | proposed                              |
| #962–#968 | Hook/tx performance refactors                            | 2026-11-27 | tequdev      | proposed (perf, no amendment)         |
| #961      | WritableSlotAPI: host-managed writable slots for Hooks   | 2026-11-23 | tequdev      | **proposed POC, marked DO NOT MERGE** |
| #952      | fix(amm): disallow locking LP tokens, port fixCleanup3_x | 2026-11-14 | tequdev      | proposed                              |
| #946      | retire fixFloatDivide amendment                          | 2026-11-11 | tequdev      | proposed                              |
| #944      | retire fixPageCap amendment                              | 2026-11-11 | tequdev      | proposed                              |

Note: the PR list was read from page 1 only. Draft status was not parsed.

### Rumour

- None recorded in this file.

## 8. Hooks for my project (xrp.eco donation / relief)

Three hook ideas. Each lists host functions and one risk.

1. **Donation-box spending guard.** Hook on a donation box account. Reject outgoing Payments above a per-period cap.
   - Host functions: `otxn_type`, `otxn_field`, `state`, `state_set`, `ledger_last_time`, `accept`, `rollback`.
   - Risk: state is 32-byte keys and 256-byte values at time of writing. Cap tracking must fit; large histories will not.

2. **Relief auto-forward.** Hook on an incoming donation. Emit a payment split to a list of relief-recipient accounts.
   - Host functions: `otxn_field`, `hook_param`, `etxn_*`, `prepare`, `emit`, `accept`.
   - Risk: every emitted tx is a tx on the chain; fee and reserve rules apply, and an incorrect split can strand funds. Strong execution fees are paid by the donor.

3. **Claim rate limiter.** Hook on a relief-recipient account. Allow one claim per period, track last claim with state.
   - Host functions: `ledger_last_time`, `state`, `state_set`, `otxn_type`, `accept`, `rollback`.
   - Risk: Hook rollback is available to the TSH; a weak TSH cannot rollback the whole tx, so the limiter must be on the strong side or it will not block the originating tx.

Limits: JSHooks is alpha. Export (XRPL-side control) is not live, so do not design for XRPL-account control yet.

## Open questions

1. PWALoader and OnChainManifests: RPC says enabled; roadmap says "ready for amendment". Which is current? Needs a later RPC check or roadmap fix.
2. NamedHook (roadmap) vs NamedHooks (RPC name). Same item? Confirm.
3. Balance Rewards 4% per annum: confirm from docs or source.
4. Import / Burn-to-Mint mechanics: docs path returned 404. Need the correct page.
5. Export: is there an open PR? Not found on page 1 of PRs.
6. JSHooks: PR link not found.
7. Whether `hook_again` and the emit limits (per-hook emit count) apply on mainnet now. Docs say "HooksUpdate2" for one emit feature, which is not enabled.

## Sources

- Xahau docs home and pages: https://docs.xahau.network/ and https://xahau.network/docs/
  - Hooks intro: https://xahau.network/docs/hooks/concepts/introduction/
  - Weak and strong: https://xahau.network/docs/hooks/concepts/weak-and-strong/
  - State management: https://xahau.network/docs/hooks/concepts/state-management/
  - Emitted transactions: https://xahau.network/docs/hooks/concepts/emitted-transactions/
  - Grants: https://xahau.network/docs/hooks/concepts/grants/
  - Hook fees: https://xahau.network/docs/hooks/concepts/hook-fees/
  - Balance Rewards: https://xahau.network/docs/features/network-features/balance-rewards/
  - URIToken: https://xahau.network/docs/features/network-features/uritoken/
  - Governance Game: https://xahau.network/docs/features/governance-game/
- Roadmap: https://xahau.network/roadmap/ (updated 2026-10-14)
- xahaud README: https://raw.githubusercontent.com/Xahau/xahaud/dev/README.md
- xahaud PRs: https://github.com/Xahau/xahaud/pulls (HTML, page 1, 2026-12-02)
- Live RPC, Xahau mainnet `feature` and `server_info`: https://xahau.network/ (2026-12-02 ~05:54 UTC). server build 2026.10.13-release+4119, network_id 21337.
- Re-checked 2026-12-05: `feature` and `server_info` on https://xahau.network/ (build 2026.10.13-release+4119, network 21337, validated ledger about 27667937). `account_objects` type hook for the Genesis account.

Blocked or unavailable:

- api.github.com: 403 (rate limit). Not retried.
- Import/B2M, versioning docs paths: 404.
- Xahaud source `Feature.cpp` paths: 404 on raw.githubusercontent.
