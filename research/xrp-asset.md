# XRP as an asset

last checked: 2026-12-05

## Summary

1. Total XRP is capped at 100 billion. Supply only goes down, because transaction fees are destroyed.
2. On the validated mainnet ledger 108709431 (2026-12-02 05:53 UTC), total coins were 99,985,529,294.974062 XRP. That is about 14.47 M XRP destroyed.
3. Ripple escrow holds 30.8 B XRP in 97 escrow objects, all in 8 of the 20 "Ripple Escrow Wallet" accounts (checked 2026-12-02 and again 2026-12-05; the total did not change). Live escrow is below the 38 B that xrpl.org still reports for October 2024.
4. Base reserve is 1 XRP and owner reserve is 0.2 XRP per object. Both are read live and match xrpl.org.
5. RLUSD issuer `rMxCKbEDwqr76QuheSUMdEGf4B9xJ8m5De` had 739.4 M RLUSD outstanding on 2026-12-02 and 699.3 M on 2026-12-05 (gateway_balances, mainnet). Its account flags are decoded below and did not change. Exchange flows were not measured.

Data rule for this file: mainnet values come from live RPC (`https://xrplcluster.com/`) on 2026-12-02. Docs values are dated when fetched. No price data is used.

## Changes since last check (2026-12-05)

| Item                                  | Was (2026-12-02)                                   | Now (2026-12-05)                                                         | Source                                                                                                                                                      |
| ------------------------------------- | -------------------------------------------------- | ------------------------------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Total coins                           | 99,985,529,294.974062 XRP at ledger 108709431      | 99,985,523,770.890939 XRP at ledger 108782664 (2026-12-05 14:02:10 UTC)  | `ledger` RPC, https://xrplcluster.com/                                                                                                                      |
| Destroyed so far (derived)            | 14,470,705.025938 XRP                              | 14,476,229.109061 XRP (100,000,000,000 minus total coins; still derived) | same                                                                                                                                                        |
| RLUSD outstanding                     | 739,416,851.5015217 RLUSD at ledger 108709453      | 699,347,048.711522 RLUSD at ledger 108782708 (down about 40.07 M)        | `gateway_balances`, https://xrplcluster.com/, 2026-12-05                                                                                                    |
| Escrow objects                        | 97 objects, 30,800,000,000 XRP, across 20 accounts | unchanged; the objects sit in 8 accounts                                 | `account_objects` type escrow for the 23 addresses in https://ripple.com/.well-known/xrp-ledger.toml (20 labelled "Ripple Escrow Wallet"), ledger 108782708 |
| Base reserve, owner reserve, base fee | 1 XRP, 0.2 XRP, 10 drops                           | unchanged                                                                | `server_info` and `fee` RPC on mainnet and testnet, 2026-12-05                                                                                              |
| Issuer account flags                  | 2174353408 (0x819A0000)                            | unchanged                                                                | `account_info`, https://xrplcluster.com/, ledger 108782694                                                                                                  |

## 1. Total supply and fee burning

| Item                          | Value                                                                 | Status                          | Source                                                                                         |
| ----------------------------- | --------------------------------------------------------------------- | ------------------------------- | ---------------------------------------------------------------------------------------------- |
| Maximum supply                | 100,000,000,000 XRP. No more than this can ever be created.           | Live rule (protocol)            | [VERIFIED: https://xrpl.org/about/xrp] (fetched 2026-12-02)                                    |
| Total coins, ledger 108709431 | 99,985,529,294.974062 XRP (`total_coins` = 99985529294974062 drops)   | Live mainnet 2026-12-02         | [VERIFIED: `ledger` RPC, https://xrplcluster.com/, 2026-12-02]                                 |
| Destroyed so far (derived)    | 100,000,000,000 − 99,985,529,294.974062 = 14,470,705.025938 XRP       | Derived from the two rows above | [UNVERIFIED] from the rows above                                                               |
| Fee destruction rule          | Each transaction must destroy its cost. The cost is paid to no party. | Live rule                       | [VERIFIED: https://xrpl.org/docs/concepts/transactions/transaction-cost] (fetched 2026-12-02)  |
| Base fee                      | 10 drops (0.00001 XRP)                                                | Live mainnet                    | [VERIFIED: `fee` RPC, 2026-12-02] and `server_state` (reserve_base 1000000 drops, base_fee 10) |

Notes:

- `total_coins` falls only by burned fees. Some destruction may come from other protocol paths. The RPC does not split this, so [UNVERIFIED] for any split.
- Fee size is small. A later load-based fee rise is not measured here.

## 2. Escrowed supply

| Item                                     | Value                                                                | Status                                                                     | Source                                                                                         |
| ---------------------------------------- | -------------------------------------------------------------------- | -------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------- |
| Original lock                            | 55 B XRP locked in escrow (55% of 100 B).                            | Docs, historical                                                           | [VERIFIED: https://xrpl.org/about/xrp] (fetched 2026-12-02)                                    |
| Escrow wallets                           | 20 accounts labelled "Ripple Escrow Wallet #01" to "#20"             | Published list                                                             | [VERIFIED: https://ripple.com/.well-known/xrp-ledger.toml] (fetched 2026-12-02)                |
| Escrow objects on mainnet                | 97 objects, total 30,800,000,000 XRP                                 | Live mainnet, ledger 108709431; unchanged at ledger 108782708 (2026-12-05) | [VERIFIED: `account_objects` type=escrow, https://xrplcluster.com/, 2026-12-02 and 2026-12-05] |
| Escrow last stated in docs               | About 38 B XRP remained in escrow as of October 2024.                | Docs, dated                                                                | [VERIFIED: https://xrpl.org/about/xrp] (fetched 2026-12-02)                                    |
| Earliest `FinishAfter` in the escrow set | Ripple epoch 852076800 = 2027-01-01 00:00 UTC. Latest is about 2029. | Live mainnet                                                               | [VERIFIED: `account_objects` as above; converted with +946684800]                              |

Notes:

- Live escrow (30.8 B) is about 7.2 B below the October 2024 docs figure. The drop is consistent with scheduled releases. [UNVERIFIED] The release mechanism is not confirmed in a primary source here.
- The 20 wallet balances also add up to about 1,000,004,151 XRP. These are balances on the wallets themselves, separate from the 30.8 B in escrow objects. [UNVERIFIED] The split between the two was not checked against any Ripple statement.
- Third-party trackers quote different escrow totals (for example 31.10 B). These are not primary sources and are not used.

## 3. Reserves

| Item             | Value                                                 | Status                   | Source                                                                                                                                      |
| ---------------- | ----------------------------------------------------- | ------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------- |
| Base reserve     | 1 XRP (1000000 drops)                                 | Live mainnet, 2026-12-02 | [VERIFIED: `server_state` RPC, https://xrplcluster.com/]; [VERIFIED: https://xrpl.org/docs/concepts/accounts/reserves] (fetched 2026-12-02) |
| Owner reserve    | 0.2 XRP per object (200000 drops)                     | Live mainnet, 2026-12-02 | As above                                                                                                                                    |
| Free trust lines | The first two trust lines need only the base reserve. | Docs                     | [VERIFIED: https://xrpl.org/docs/concepts/accounts/reserves] (fetched 2026-12-02)                                                           |

Reserves lock XRP. They are not destroyed. A closed account returns its reserve to the owner.

## 4. Exchanges and the ledger

- This section is not measured. No primary source on exchange custody or flows was read in this pass.
- [UNVERIFIED] Any claim about exchange balances, deposits or withdrawals is not confirmed here.
- Ledger-side mechanics that are verified: payments and offers settle on the ledger, and fees are destroyed (section 1).

## 5. Stablecoins on the XRPL (RLUSD)

### 5.1 Issuer

| Item                | Value                                                                                                                     | Status       | Source                                                                                                             |
| ------------------- | ------------------------------------------------------------------------------------------------------------------------- | ------------ | ------------------------------------------------------------------------------------------------------------------ |
| RLUSD issuer (XRPL) | `rMxCKbEDwqr76QuheSUMdEGf4B9xJ8m5De`                                                                                      | Live mainnet | [VERIFIED: https://docs.ripple.com/products/stablecoin/overview/token-addresses] (fetched 2026-12-02)              |
| Other chains        | RLUSD is also listed on Ethereum (proxy `0x8292bb45bf1ee4d140127049757c2e0ff06317ed`) and other EVM chains.               | Docs         | Same page. Not covered here.                                                                                       |
| Testnet issuer      | `rpcFL7MzZvGYFCihoUx9nrhhgAp4nSDdvG` (example in docs)                                                                    | Docs         | [VERIFIED: https://docs.ripple.com/products/stablecoin/developer-resources/rlusd-on-the-xrpl] (fetched 2026-12-02) |
| Outstanding supply  | 699,347,048.711522 RLUSD at validated ledger 108782708 (2026-12-05); 739,416,851.5015217 at ledger 108709453 (2026-12-02) | Live mainnet | [VERIFIED: `gateway_balances` RPC, https://xrplcluster.com/, 2026-12-02 and 2026-12-05]                            |

### 5.2 Issuer account flags

Read with `account_info` on the validated ledger, 2026-12-02 (ledger 108709431). `Flags` = 2174353408. Bit names from the rippled `LedgerFormats.h` (develop branch, fetched 2026-12-02).

| Flag                      | Bit        | Set? | Source                                                                                                    |
| ------------------------- | ---------- | ---- | --------------------------------------------------------------------------------------------------------- |
| lsfAllowTrustLineClawback | 0x80000000 | Yes  | [VERIFIED: https://raw.githubusercontent.com/XRPLF/rippled/develop/include/xrpl/protocol/LedgerFormats.h] |
| lsfDepositAuth            | 0x01000000 | Yes  | As above                                                                                                  |
| lsfDefaultRipple          | 0x00800000 | Yes  | As above                                                                                                  |
| lsfDisableMaster          | 0x00100000 | Yes  | As above                                                                                                  |
| lsfDisallowXRP            | 0x00080000 | Yes  | As above                                                                                                  |
| lsfRequireDestTag         | 0x00020000 | Yes  | As above                                                                                                  |
| lsfRequireAuth            | 0x00040000 | No   | As above                                                                                                  |
| lsfGlobalFreeze           | 0x00400000 | No   | As above                                                                                                  |
| lsfNoFreeze               | 0x00200000 | No   | As above                                                                                                  |

Other issuer fields (live, 2026-12-02): `RegularKey` null, `Domain` = `ripple.com` (hex 68747470733A2F2F726970706C652E636F6D2F), `TransferRate` null, `OwnerCount` 19, `Balance` 99449419 drops.

Meaning, with care:

- Clawback is enabled. The issuer can claw back tokens, under the rules of the protocol. This is a live fact from flags. Its use policy is not checked here.
- Global freeze is not in force, and NoFreeze is not set. NoFreeze is the flag that gives up the power to freeze, so the issuer keeps the power to freeze one trust line or all of them. [VERIFIED: flag decode above; https://xrpl.org/docs/concepts/tokens/fungible-tokens/freezes]
- `lsfDisableMaster` is set, there is no `RegularKey`, and the account has one signer list (`account_info` with `signer_lists: true`, mainnet ledger 108709662, 2026-12-02). So the issuer signs only by multi-signature. [VERIFIED: live RPC] An earlier read without `signer_lists: true` reported no list; that read was wrong.

### 5.3 Holders

- `account_lines` scan of the issuer returned about 44,752 RLUSD trust-line entries. The scan was not reconciled with `gateway_balances` (the summed balances disagree with the 739 M figure). [UNVERIFIED] Use the 739 M figure only, until reconciled.

## 6. Regulated and business uses

- [UNVERIFIED] Regulated or business uses (payments, tokenization, compliance tooling) were not researched in this pass. The RLUSD transparency page and whitepaper were found but not read in full.

## Open questions

1. How is the scheduled escrow release run, and what is the exact monthly amount? Need a primary source (Ripple statement or escrow docs), not the docs table from 2024.
2. Reconcile RLUSD holder balances: the paginated `account_lines` sum does not match `gateway_balances` (739 M). Which side of each line counts?
3. The issuer signs by multi-signature (one signer list, section 5.2). Who holds the signer keys, and what quorum does the list set?
4. Which RLUSD reserve and audit claims are live versus stated? Read `https://ripple.com/solutions/stablecoin/transparency` and the whitepaper, and tag each claim.
5. Exchange balances and flows: no primary source yet. Find an exchange-side source or measure from ledger flows.
6. What share of `total_coins` is held in escrow objects versus escrow wallet balances versus other accounts? Need a full account census, not done here.

## Sources

- XRP supply, escrow (55 B, Oct 2024 figure): https://xrpl.org/about/xrp (fetched 2026-12-02)
- Transaction cost, fee destruction: https://xrpl.org/docs/concepts/transactions/transaction-cost (fetched 2026-12-02)
- Reserves: https://xrpl.org/docs/concepts/accounts/reserves (fetched 2026-12-02)
- Ripple escrow wallet list: https://ripple.com/.well-known/xrp-ledger.toml (fetched 2026-12-02)
- RLUSD token addresses: https://docs.ripple.com/products/stablecoin/overview/token-addresses (fetched 2026-12-02)
- RLUSD on XRPL: https://docs.ripple.com/products/stablecoin/developer-resources/rlusd-on-the-xrpl (fetched 2026-12-02)
- Ledger flags: https://raw.githubusercontent.com/XRPLF/rippled/develop/include/xrpl/protocol/LedgerFormats.h (fetched 2026-12-02)
- Live RPC on mainnet, `https://xrplcluster.com/`, date 2026-12-02: `server_info`, `ledger` (validated 108709431), `fee`, `server_state`, `account_info` (issuer, escrow wallets), `account_objects` (escrow, signer_list), `gateway_balances` (issuer, validated 108709453), `account_lines` (issuer, partial scan).
- Blocked or unused: no site returned 403/429/CAPTCHA for the URLs above. Third-party trackers (xrp-insights.com, xrpldashboard.com, crypto.news, coincurrentsdaily.com) were seen in search results and not used as sources.
- Documentation/code inconsistency found: xrpl.org/about/xrp says "As of October 2024 38B XRP remains in escrow". Live escrow is 30.8 B on 2026-12-02 and 2026-12-05. The docs page is stale and was still unchanged on 2026-12-05; not edited here (outside this file).
