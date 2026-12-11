# Demo data and accounts

> English translation of [data.md](../../demo/data.md). The Japanese file is the source; where they differ, it wins.

This page covers the demo data, accounts, and the steps to set them up. All of it is testnet only. Nothing here is needed to run production (mainnet). The code locations, and what to remove when moving to production, are in [README.md](README.md).

| What to set up            | Where it lives            | How to create it                                       |
| ------------------------- | ------------------------- | ------------------------------------------------------ |
| Local sample data         | Local D1 and testnet      | `vp run demo:seed`, `vp run demo:seed:ledger`          |
| Demo rows on the live app | Live app's D1 and testnet | `prod-seed` via `POST /api/relief-demo`                |
| Relief demo accounts      | Testnet                   | `RELIEF_DEMO_SEED` and `tools/demo/relief-accounts.ts` |

## Local sample data

For local development and the demo. Testnet only. Not used in production.

| Command                   | What it does                                                                                                                                                                                                                                                                                                               |
| ------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `vp run demo:seed`        | Always deletes and rebuilds the local D1, then loads the sample data (`vp run dev:setup` also calls this). For the board and the disaster map, it also creates, with drizzle-seed, 54 [Demo] posts (with location, signed) in 5 zones. `/relief` does not count them (their accounts are not eligible, so the count is 0). |
| `vp run demo:seed:ledger` | Funds the sample wallets from the testnet faucet, then sends the donations, payments and escrows on the ledger.                                                                                                                                                                                                            |

They do not run in production, for three reasons.

- `void db seed` only touches the local D1 (`.void/v3`).
- Both commands first call `assertTestnet()` (`db/demo/wallets.ts`). If `XRPL_NETWORK` is not testnet, they stop.
- `demo:seed:ledger` always uses the testnet RPC and faucet.

### Login accounts (development only)

The passwords are for development and are assumed to be public (`db/demo/data.ts`). They are not created in the production D1.

| Email                | Password             | Name                  | Role                                                                          |
| -------------------- | -------------------- | --------------------- | ----------------------------------------------------------------------------- |
| `organizer@xrp.eco`  | `eco-organizer-dev`  | Amakusa Help Net      | Organizer (donation boxes in Kumamoto, Shizuoka, Miyagi, Hokkaido, Hyogo)     |
| `organizer2@xrp.eco` | `eco-organizer2-dev` | Yukiguni Kerosene Run | Organizer (donation boxes in Niigata, Ishikawa, Tokyo, Kochi, Osaka, Okinawa) |
| `admin@xrp.eco`      | `eco-admin-dev`      | xrpeco operations     | Admin (`role: admin`)                                                         |

### Wallets

Automated steps cannot create passkey wallets. So the sample keys are stored in `.void/seed-wallets.json` (not tracked by git). If the file does not exist, `demo:seed` creates it. Each checkout gets different keys.

| Name                                          | Role                                                                                                              |
| --------------------------------------------- | ----------------------------------------------------------------------------------------------------------------- |
| Donation box `id` (15 boxes)                  | The receiving account of each donation box                                                                        |
| `haruka`                                      | A resident affected by the disaster in Kami-Amakusa                                                               |
| `kenji`                                       | A donor in Tokyo                                                                                                  |
| `mei`                                         | A volunteer in Fukuoka                                                                                            |
| `sato`                                        | A resident of an isolated village in Niigata                                                                      |
| `yuta`, `aiko`, `daiki`, `ren`                | Residents of Kumamoto and Niigata (they post safety reports and also donate)                                      |
| The 6 in `payees` (`shop-amakusa` and others) | Payees (a lunch box shop, a home center, a fuel dealer, and others)                                               |
| `resident-1` to `resident-80`                 | Residents who posted safety reports (not on the ledger)                                                           |
| `drill-<zone>-<n>` (54 accounts)              | Residents who sign the [Demo] posts (not on the ledger; not counted by `/relief` because they hold no credential) |

- `preimages` in the file are the answers for the preparedness funds (same values as `campaign.fulfillment`).
- To act as an organizer, paste the family seed of a donation box `id` into the import on `/wallet`.
- To recreate the keys, delete the file, then run `demo:seed` and `demo:seed:ledger`.

### Storyline

The basis is the real JMA feed fixtures in `src/news/__tests__/fixtures`. On 2026-11-19 an earthquake with a maximum shindo of 5-lower hit Amakusa and Ashikita in Kumamoto Prefecture. On 2026-11-21 a level 4 landslide warning was issued in Niigata Prefecture.

| Data                          | Count                      | Contents                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| ----------------------------- | -------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Donation boxes (`campaign`)   | 15                         | RELIEF 9 (`amakusa-meals`, `ashikita-roofs`, `niigata-kerosene`, `noto-mimamori`, `tokyo-kodomo`, `noto-water`, `miyagi-shelter`, `osaka-foodbank`, `hokkaido-winter`), SONAE 6 (`kumamoto-sonae`, `shizuoka-sonae`, `kochi-sonae`, `okinawa-typhoon`, `hyogo-sonae`, `niigata-sonae`). RELIEF boxes have payees (`campaign_payee`, 6 rows). Spending reports (`campaign_update`) are 10 for RELIEF and 1 for `niigata-sonae`. SONAE is not yet unlocked (the 11-18 quake was only 5-lower). Only `niigata-sonae` has passed its deadline (11-20) and has reports, so the thank-you senbazuru (`SenbazuruBox`) and refund bonus (`BonusPanel`) screens can be seen as they are. |
| Bulletin posts (`post`)       | 26 (+ 54 drill = 80 total) | Signed. In addition to 26 regular posts, 54 [Demo] posts for the board and map are created with drizzle-seed. If any post fails `checkPost`, the seed stops.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| Safety reports (`anpi`)       | 90                         | 10 are hand-written. 80 are made with drizzle-seed, and each resident's key signs them again. If `ANPI_SEED` (2026) is the same, the result is the same.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| Disaster information (`news`) | 7                          | Fixtures are read by the same functions as `crons/_news.ts`. Critical rows are marked as already notified, so no push is sent.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| RLUSD index (`rlusd_flow`)    | synthetic sample           | Inserts synthetic RLUSD donation rows (`rlusdDemo`) for `ashikita-roofs` so the RLUSD UI can be viewed locally.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |

What `demo:seed:ledger` sends to the ledger:

1. It funds the 8 sample people (`people`: `haruka`, `kenji`, `mei`, `sato`, `yuta`, `aiko`, `daiki`, `ren`) from the faucet. It does not fund the donation boxes, because that would count as donations.
2. It sends 24 donations with messages. The 2 XRP to each of the 6 SONAE boxes creates the account that the escrow is sent to.
3. It deposits 6 preparedness funds (`kenji` → `kumamoto-sonae` 15 XRP, `mei` → `shizuoka-sonae` 10 XRP, `ren` → `kochi-sonae` 8 XRP, `aiko` → `okinawa-typhoon` 10 XRP, `daiki` → `hyogo-sonae` 12 XRP, `sato` → `niigata-sonae` 6 XRP). The preparedness funds are made at the real time, so the `niigata-sonae` fund comes after its deadline (11-20) and is not eligible for the refund bonus. This is data for viewing the screen.
4. It pays 12 XRP from `amakusa-meals` to the lunch box shop.

If the lunch box shop account already exists, it assumes everything is done and does nothing. If you run it again after it stopped partway, donations can be counted twice. The ledger index is built every 2 minutes by `crons/ledger.ts`. To see it sooner, call `*/2 * * * *` using the steps to run the cron locally in [maintenance.md](../maintenance.md).

## Demo rows on the live app (prod-seed)

The local seed does not reach the live testnet app. Instead, the server creates, with its own demo keys, 9 demo donation boxes, 4 shops, 22 [Demo] posts and 10 safety reports (`src/demo/prodSeed.ts`. The contents are in `src/demo/prodSeedData.ts`). The safety reports are the same as the 10 hand-written local ones. Every spending report is signed with its box key. A report that explains a payment carries that payment's hash from the ledger (the shop payments of `amakusa-meals` and `osaka-foodbank`). `amakusa-meals` moves 6 XRP to a voucher issuer account (`voucher-amakusa`), which issues 4 vouchers (MPT) worth 1 XRP each. They show as the box's voucher on the box page and on `/vouchers`. One box (`noto-water`) also gets an RLUSD trust line. This lets people without RLUSD try a donation that they pay for in XRP and that arrives as RLUSD, on the live app. Open `/relief` with an `admin` account ([maintenance.md](../maintenance.md#assign-relief-staff)) and run this in the DevTools console.

```js
const prodSeed = async (body) =>
  (
    await fetch('/api/relief-demo', {
      body: JSON.stringify({ action: 'prod-seed', ...body }),
      headers: { 'content-type': 'application/json' },
      method: 'POST',
    })
  ).json();

await prodSeed({ dryRun: true }); // Plan only (sends nothing)
await prodSeed({}); // Send to the ledger and insert the rows. Repeat until `complete: true` is returned
await prodSeed({ undo: true }); // Delete the boxes, posts, payees, reports and safety reports with fixed ids
```

- Keys are derived from `RELIEF_DEMO_SEED` as `prod-seed/<name>`. The ids are fixed and rows are inserted with `INSERT OR IGNORE`, so running it again does not add more. Only a spending report is rewritten, when it has no signature or the payment hash it cites changed (its IPFS copy is then made again).
- If the server's `XRPL_NETWORK` is not testnet (including when unset), the response is 403 (`testnet_only`). Only one run happens at a time (`prod_seed_busy`).
- After `undo`, what remains is the operator account rows (`prod-seed-*@prod-seed.invalid`) and the ledger transactions.
- The login accounts above are not created in the live app's D1.

### Donation box opened during recording (voucher scene)

The `voucher` scene (`tools/demo/record.ts`; not used by the v2 video. It still issues vouchers on the box page, so it cannot be filmed on the current screens, where a dedicated `/vouchers` issuer issues them) opens one donation box on production each time it is recorded. Unlike the `prod-seed` boxes, its keys are in a virtual passkey used only for that run (`undo` does not delete them). `record.ts` saves a backup of the organizer's wallet to `<out>/voucher-organizer.txt`. Import it on `/wallet` to settle with shops, collect the vouchers, check the balance, and close the box.

The first box in the table below was recorded before this export was added, so its keys are not saved. About 24 XRP is still in its account, and the app's "close" is refused by `BOX_HOLDS_XRP`. So that donations do not keep arriving at an account without keys, `campaign.closedAt` in D1 was set directly to mark it closed (`vp exec void db execute --remote`. To undo, set `closedAt` back to `NULL`). It does not appear in the `/give` list, and the box page says it is closed and no longer accepts donations. Past donations and payments remain on the page and the ledger, and the audit report counts them. The test XRP in the account and the remaining issued vouchers cannot be moved.

| Box                                                                                | What is on the ledger                                                                                                                                                                                                                          |
| ---------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| "Meal vouchers for shopping street (drill)" (`rJd8WtDJ6NKoPs7d9M4RKKE2GBPuBM9ZBC`) | Voucher issue `65F3360D37FB…`, 500 issued to households, 200 spent from households to shops `B43F91803DF9…`. Expires 2026-12-29. The shops have not returned the vouchers to the box, so they are not settled.                                 |
| "Meal vouchers for shopping street (drill)" (`rLUkocCFiyzAtvXA4ZVFoqhYgVppKWy1qf`) | Voucher issue `522F66825261…`, 500 issued to households, 200 spent from households to shops `500651BE0557…`. Its keys are in `tools/demo/out/film7/voucher-organizer.txt` (not tracked by git), so you can settle, collect, and close the box. |

## Demo-only API

`POST /api/relief-demo` (`routes/api/relief-demo.ts`) accepts only 3 actions that set up the demo accounts and data. Only an `admin` (`requireAdmin`) can call them; `staff` gets 403 `admin_only`. If the server's `XRPL_NETWORK` is not testnet, the response is 403 (`testnet_only`). If `RELIEF_DEMO_SEED` is missing, it is 503 (`not_configured`). `dryRun: true` returns only the plan and sends nothing.

| `action`        | What it does                                                                                                                    | Guards                                                                                                                                                                              |
| --------------- | ------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `refill`        | Returns the RLUSD the demo households received to the original donors                                                           | If an open relief escrow exists, 409 (`escrows_open`). Only one at a time (`refill_busy`). The destinations are set by the plan (`planRefill`), and the request cannot choose them. |
| `open-accounts` | Opens, on the testnet public faucet, any seed-derived demo accounts not yet on the ledger                                       | Only one at a time (`accounts_busy`). Sends nothing to accounts that are already open. The accounts to open are set by the seed, so the faucet cannot be pointed at any account.    |
| `prod-seed`     | Creates the demo donation boxes, shops, [Demo] posts and safety reports ([section above](#demo-rows-on-the-live-app-prod-seed)) | Only one at a time (`prod_seed_busy`). `undo` deletes only the rows with fixed ids.                                                                                                 |

When you have the seed locally, you can do the same with `tools/demo/relief-accounts.ts` (`--refill`, `--fund`) ([owner-steps.md](owner-steps.md)).

## Relief demo accounts (`RELIEF_DEMO_SEED`)

The `/relief` demo derives, from one secret `RELIEF_DEMO_SEED` (`src/demo/keys.ts`), the accounts for 3 donors, a simulated city office (issuer), the keeper (returns), the proxy, and 5 households. The addresses are pasted in `src/demo/scenario.ts`. If the seed derives a different address, the server refuses to sign. The addresses of the mock resident register (`jumin`, `JUMIN_ROLE`) and the 3 issuer signers (`cosign-*`) are not pasted.

- To create: `vpx tools/demo/relief-accounts.ts` prints the seed and addresses. `--fund` sets up the funds and trust lines. With `RLUSD_FAUCET_SEED` (an account holding testnet RLUSD), the same `--fund` tops the three donors up to 30 RLUSD each; without it, donors get RLUSD from tryrlusd.com.
- To store: `void secret put RELIEF_DEMO_SEED`. Without it, `/relief` only reads the ledger, and the return cron sends nothing.
- Steps before and after recording (refilling RLUSD, proxy Tickets, resetting credentials, checking state) are in [owner-steps.md](owner-steps.md).

### Replacing the seed

Replacing `RELIEF_DEMO_SEED` changes all the demo accounts. Paste the addresses that `vpx tools/demo/relief-accounts.ts` prints into `src/demo/scenario.ts`, then deploy. If they do not match, the server refuses to sign. Open the new accounts with `--fund`. If you replace the seed after the issuer has moved to 2-of-3, first roll back with `--multisig --rollback --apply`.

### Open missing relief demo accounts (once only)

Because the production seed exists only as a Workers secret, any seed-derived demo accounts that are not yet active on the ledger can be opened from the server. Open `/relief` with an `admin` account ([maintenance.md](../maintenance.md#assign-relief-staff)) and run this in the DevTools console.

```js
const openAccounts = async (dryRun) =>
  (
    await fetch('/api/relief-demo', {
      body: JSON.stringify({ action: 'open-accounts', dryRun }),
      headers: { 'content-type': 'application/json' },
      method: 'POST',
    })
  ).json();

await openAccounts(true); // Only list accounts not yet opened (sends nothing)
await openAccounts(false); // Open only the unopened accounts on the testnet faucet. Opened accounts appear in `opened`
```

- If the server's `XRPL_NETWORK` is not testnet, the response is 403 (`testnet_only`). Accounts already open are skipped, so a second run sends nothing and returns `opened: []`. Newly opened donor and household accounts also get an RLUSD trust line.
- With the seed locally, `RELIEF_DEMO_SEED=… vpx tools/demo/relief-accounts.ts --fund` opens them the same way. This one also resets the trust lines for all donor and household accounts and shows the RLUSD balances.

### Make the issuer 2-of-3 (once only)

Make the simulated city office (issuer) a 2-of-3 SignerList of `cosign-server`, `cosign-oracle`, and `cosign-reviewer`, and disable the master key ([architecture.md](../architecture.md#2-of-3-multisig-for-the-issuer)). First look at the plan, check it, then send. The testnet issuer has it applied (SignerListSet `D4B8CF53…`, AccountSet `F3274099…`).

```sh
RELIEF_DEMO_SEED=… vpx tools/demo/relief-accounts.ts --multisig           # Plan only (sends nothing)
RELIEF_DEMO_SEED=… vpx tools/demo/relief-accounts.ts --multisig --apply   # SignerListSet, then AccountSet asfDisableMaster after verification
```

- The SignerList uses one owner reserve on the issuer (0.2 XRP on testnet). Signer accounts need no funds.
- If the issuer has a RegularKey, it refuses. A single key would be able to sign alone.
- After sending, "1. Issue a credential" on `/relief` does not reach the ledger right away. It shows as "Waiting for the second signature." Approve it with a `staff` or `admin` account different from the one who requested it. For the demo recording you need 2 staff accounts ([maintenance.md](../maintenance.md#assign-relief-staff)).
- To roll back: the master key is disabled, so removing the SignerList is itself a transaction that needs 2 signatures. The tool first restores the master key with the keys of 2 signers (`AccountSet` with `ClearFlag` 4, multisig), then deletes the SignerList with the master key (`SignerListSet` with `SignerQuorum` 0). If 2 signer keys are not both available, it cannot be rolled back.

```sh
RELIEF_DEMO_SEED=… vpx tools/demo/relief-accounts.ts --multisig --rollback           # Plan only
RELIEF_DEMO_SEED=… vpx tools/demo/relief-accounts.ts --multisig --rollback --apply
```
