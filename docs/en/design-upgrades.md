# Production Upgrade & Extension Design

> English translation of [design-upgrades.md](../design-upgrades.md). The Japanese file is the source; where they differ, it wins.

This document collects the design for moving xrpeco from a testnet demo to a production app, in eleven areas: privacy, direct emergency aid, proxy claims, taking `/relief` to production, an admin console behind Cloudflare Access, multisig for the MPT voucher issuer, the login passkey and the wallet, board posts from external wallets, reducing the dependence on D1, serializing server-signed accounts together with the origin written to the ledger, and the cost of the crons and Durable Objects.

Each section heading says how much of it runs in the code (partly implemented, not implemented, under consideration, no change now). The specifications of what runs are in [architecture.md](architecture.md) and [transactions.md](transactions.md). No design here changes the rule that the ledger (XRPL) is the source of truth.

---

## 1. Privacy Hardening (not implemented)

### Needed before production

| Risk                                             | Today                                                                                                                                                                                                                                                                                                                                                 | Production mitigation                                                                                                                                                                           |
| ------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Dictionary attacks on `govHash`                  | New grant memos carry a keyed `person` (SHA-256 of the server secret and the unkeyed resident hash, first 32 hex, `residentRefs`). Without the secret, no one can test a guessed resident ID against it. Older grant memos keep the unkeyed `govHash` (first 16 hex of `SHA-256(eventCode + ":" + residentId)`), and duplicate detection matches both | Move the key to a per-disaster municipal secret `K_event` as `HMAC-SHA256(K_event, residentId)`, keeping duplicate detection on the ledger while taking the key out of the app operator's hands |
| Linking addresses to personal names              | The demo screens show mock household names                                                                                                                                                                                                                                                                                                            | Production screens and APIs hold no resident names or addresses. A household keeps its address on its own device, and the ledger is read only for `ECO_RISAI_<event>` and hashes                |
| Location re-identification on `/anpi` & `/board` | Board posts can optionally attach a location rounded to 2 decimals (~1 km); `/anpi` stores no location                                                                                                                                                                                                                                                | Default public posts to municipality level or a 500 m grid, so no one is located near a shelter or home                                                                                         |

---

## 2. Direct Emergency Aid Extension (`DIRECT_EMERGENCY`, not implemented)

### The two box kinds today, and what is missing

The code has two donation box kinds (`db/schema.ts`, `pages/new.tsx`):

1. `RELIEF` (immediate aid box): gifts arrive at once at an aid organization's or base's account. `DestinationTag` on `/give` names the purpose (general, donations to victims, operating support).
2. `SONAE` (preparedness pledge box): donors lock funds in their own name with `EscrowCreate` ahead of time, released only when an earthquake of JMA intensity 6-lower or more strikes the chosen prefecture.

What is missing is a way for individual donors to send small amounts straight to affected households right after a disaster, with what goes unclaimed returned at a deadline. It sits between `/relief`, for municipalities and large funds, and `RELIEF` boxes, for organizations.

### Design: a two-phase direct emergency pool

It combines the existing `XLS-70` credentials and `XLS-85` escrows in two phases (for floods and JMA Level 5 alerts, see [emergency.md](emergency.md#4-detailed-flood-relief-design-government-sources--two-stage-payouts)). None of this section is in the code.

```text
[Individual Donors] --(Payment / EscrowCreate)--> [Emergency Personal Pool (2-of-3 Multisig)]
                                                         |
       +-------------------------------------------------+----------------------------------------+
       | Phase 1: 0–72 hours (small, immediate)          | Phase 2: after assessment (full grant) |
       v                                                 v
 [Fixed RLUSD EscrowCreate]                        [Statute-table EscrowCreate]
  - Eligible: ECO_JUMIN (affected ward) + 6-lower+  - Eligible: ECO_RISAI_<event> (city-approved)
  - Per-household cap: e.g. 50–100 RLUSD            - Per-household cap: set by the statute tables
  - CancelAfter: 7 days                             - CancelAfter: 30 days
  - On expiry: EscrowCancel back to the pool, or    - On expiry: EscrowCancel back to the originating
               passed on to a RELIEF box              fund or donor
```

### Rules

1. Stop double claims and mass-created accounts.
   - Phase 1 accepts only holders of a municipal residence credential (`ECO_JUMIN`) received before the disaster, so accounts made in bulk afterwards cannot claim.
   - Phase 2 allows one grant per household through the per-disaster `ECO_RISAI_<event>` (the ledger refuses a second with `tecDUPLICATE`) and a keyed `HMAC-SHA256` resident commitment.
2. Return unclaimed money on a short deadline.
   - Unclaimed Phase 1 escrows expire after 7 days and return to the pool with `EscrowCancel`. That money funds Phase 2, or goes by `Payment` (with a `Memo` naming the original disaster) to a local `RELIEF` box chosen by rules published in advance.
3. Keep accounting and legal lines apart.
   - Money individual donors give to the pool as donations to victims and an organization's operating money sit in separate accounts, and every movement can be checked on the ledger.

---

## 3. Proxy Logic Hardening (not implemented)

### Needed before production

- One-to-one binding and revocation: add builders for authorizing a single family or volunteer account with `DepositPreauth.Authorize`, and for revoking at once with `DepositPreauth.Unauthorize` and `UnauthorizeCredentials`. Neither exists today.
- The proxy cap and the reserve: today's `MAX_PROXIES = 3` saves the testnet issuer's reserve. When a proxy is added, ended credentials are deleted with `CredentialDelete` to free places (`setUpProxyClaims`). A production municipality with 1,000 proxies plans 200 XRP of owner reserve (0.2 XRP per credential), and a daily cron deletes ended credentials (`readExpiredProxies()`).
- Spending after a claim: the RLUSD from `EscrowFinish` lands in the household's account, never the proxy's (the escrow's `Destination` on the ledger decides). For a resident without a phone to spend it at a shop, `/proxy` offers two things today:
  - Family delegation (`DelegateSet`): once the resident allows it, a relative pays from the resident's account with the relative's own key (XRP, RLUSD, MPT vouchers). The resident still needs a wallet.
  - Paper vouchers: a relative or helper locks their own XRP in an escrow that one chosen shop can take once, and prints its QR.
  - There is no way to turn a relief grant's RLUSD into a paper voucher, and no counter that exchanges a grant (not implemented). MPT vouchers move from wallet to wallet on `/vouchers` and use no paper.

---

## 4. Promoting `/relief` from Demo-Only to Production

This section is the target design: `/relief/apply` and the three tables below do not exist yet (not implemented).

### The demo's limits today

- The three aid organizations and funds (the state, the prefectures' fund, international) and the household list are written in `src/demo/scenario.ts`.
- The server derives every account's key from one secret (`RELIEF_DEMO_SEED`) and signs with it.
- Households and damage categories are mock data.

### Target (one `/relief` for demo and production)

Demo and production are not separate apps. Each disaster has a `mode: 'demo' | 'production'`, and both use the same `/relief` screen, verification (`src/relief/verify.ts`) and audit CLI (`tools/audit.ts`).

#### 1) Fund registration (`/relief/apply`)

1. Application and identity: an aid organization or fund applies with its own XRPL account (a multisig or hardware wallet is recommended) and completes the two-way check of `/.well-known/xrp-ledger.toml` and `DIDSet`.
2. Rules registered and their hash published: the target disaster, target damage categories, payment method (Disaster Relief Act or Support Act category, `law.ts`), budget cap, `CancelAfter` term and currency (RLUSD or XRP) are registered as normalized JSON, and the SHA-256 hash is fixed and published on approval.
3. Escrows signed by the fund: in production the server holds no fund keys. The fund's operator signs and sends the unsigned `EscrowCreate` transactions the console prepares (a `Batch` of up to 8, or one at a time) with their own wallet or multisig.

#### 2) Minimal D1 Schema (Ledger as Source of Truth; D1 for Review, Rules & Indexing)

| Table               | Purpose                                 | Key columns                                                                                                                                    |
| ------------------- | --------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------- |
| `relief_event`      | Disaster event registry                 | `id`, `event_code` (`ECO_RISAI_<event>`), `mode` (`demo` \| `production`), `issuer_account`, `law_hash`, `status`                              |
| `relief_fund`       | Onboarded aid organizations / funds     | `id`, `event_id`, `org_name`, `account`, `domain`, `rule_json`, `rule_hash`, `budget_micro`, `term_days`, `approval_status`                    |
| `relief_enrollment` | Household enrollment (no personal data) | `id`, `event_id`, `zone_id`, `household_account`, `gov_hmac`, `household_size`, `priority_flag`, `proxy_mode` (`none` \| `account` \| `dairi`) |

#### 3) Who signs what

| Action                           | Demo today                                                                                                                                                                                                                                                  | Production                                                                                      |
| -------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------- |
| Eligibility (`CredentialCreate`) | 2-of-3 multisig, applied to the testnet issuer with its master key disabled. All three signer keys derive from one demo seed. The server adds the second signature when another staff member approves (a signature made on another device is also accepted) | Municipal 2-of-3 multisig, each staff member signing on their own device or HSM                 |
| Disbursement (`EscrowCreate`)    | The server signs with the fund account's key                                                                                                                                                                                                                | The fund signs from its own wallet or multisig                                                  |
| Claim (`EscrowFinish`)           | The server signs with the mock household's and proxy's keys                                                                                                                                                                                                 | The household or an accredited proxy signs on their own passkey device (offline with `Ticket`)  |
| Expiry return (`EscrowCancel`)   | The keeper cron (a `Batch` for two or more); anyone can send it                                                                                                                                                                                             | Anyone can send it. The keeper only pays the fee and has no authority to move money             |
| Verification & audit             | `Verify` and `tools/audit.ts` read the public ledger                                                                                                                                                                                                        | The same `Verify` and `tools/audit.ts`, used on production funds and municipalities as they are |

#### 4) Spreading out the rules in steps

- Phase 1 (today's extension): amounts are computed from the statute tables ([architecture.md](architecture.md#statute-based-payment-rules)), and the class, method and amount are written in the `EscrowCreate` memo.
- Phase 2 (primary data): signed responses from JMA disaster XML and satellite SAR analysis APIs are kept as evidence, hashed as received.
- Phase 3 (no single server): several independent nodes (candidate: Evernode) sign to agree on the amount inputs, and the rules themselves run on the ledger (candidates: XRPL Smart Escrows XLS-100 or Xahau Hooks; which chain RLUSD lives on decides first).

---

## 5. Admin Console behind Cloudflare Access (not implemented)

### Goal

- Guard the operator console (`/admin`) with a gate separate from the app's own sign-in. The gate is Cloudflare Access (Zero Trust), and who passes is decided by a team in the GitHub Organization `xrpeco`. Access's GitHub rule checks only an Organization and its teams (not repository permissions).

### Current state

- Roles are `user`, `staff` and `admin`. An `admin` grants and removes `staff` on `/admin`, and each change is kept in `role_change` ([maintenance.md](maintenance.md#assign-relief-staff)). Granting or removing `admin` means running SQL against D1. Only the app's login (the Better Auth `admin` role) guards `/admin`; there is no second gate yet.
- The Alchemy stack `xrpeco-infra` (`alchemy.run.ts`) holds what Void does not create (AI Gateway, TURN, Turnstile, the slides) and the secrets. Void creates the app's Worker.

### Step 1: create Access with Alchemy

Add to `alchemy.run.ts`. Void creates the Worker, so the `access` setting of an Alchemy Worker does not apply; a path-scoped `self_hosted` application guards it instead.

1. Create the team `xrpeco-admins` in the Organization `xrpeco` and add only the people who use the console. Create a GitHub OAuth App with the callback `https://<team-name>.cloudflareaccess.com/cdn-cgi/access/callback`. If `xrpeco` restricts OAuth App access, approve this App.
2. `Cloudflare.Access.IdentityProvider` (`type: 'github'`). Pass the client secret through `Config.Redacted('GITHUB_CLIENT_SECRET')`, never in code.
3. `Cloudflare.Access.Policy`: `include: [{ githubOrganization: { identityProviderId, name: 'xrpeco', team: 'xrpeco-admins' } }]`, `decision: 'allow'`.
4. `Cloudflare.Access.Application`: `type: 'self_hosted'`, `domain: 'xrp.eco/admin'`, with `xrp.eco/api/admin` and `xrp.eco/api/staff-roles` (the API `/admin` calls, `routes/api/staff-roles.ts`) added to `destinations`. `allowedIdps` is GitHub only, `autoRedirectToIdentity: true`. The only served host is `xrp.eco` ([maintenance.md](maintenance.md#host-names)).
5. Add the application's `aud` to the `secrets` output as `ACCESS_AUD`, and pass it to the Worker with `vp run secrets:sync`. The team domain (`ACCESS_TEAM_DOMAIN`) is not secret, so it becomes a setting in `env.ts`.

### Step 2: check the JWT in the Worker

Access covers only the hostnames and paths it guards. The Worker always checks too, to close side doors such as per-version preview URLs.

- A middleware in front of `/admin*`, `/api/admin/*` and `/api/staff-roles` checks `Cf-Access-Jwt-Assertion` with `jose`'s `createRemoteJWKSet(<ACCESS_TEAM_DOMAIN>/cdn-cgi/access/certs)` and `jwtVerify`, with the team domain as `issuer` and `ACCESS_AUD` as `audience`.
- It returns 404 when `ACCESS_AUD` or `ACCESS_TEAM_DOMAIN` is missing, when the header is missing, or when verification fails (fail closed).
- `jose` is only a transitive dependency today; add it as a direct one.
- Tests: a valid token, a wrong `aud`, an expired token, no header, no settings. Also check that `/api/staff-roles` without the header returns 404. Signatures are reproduced with a locally made key and JWKS.

### Step 3: screens (read-only first)

1. More read-only views: today `/admin` shows the staff list and the record of role changes. To add: second approvals waiting, board reports, cron and keeper status and balances, the names of the secrets the Worker holds (never their values).
2. Writes: granting and removing `staff`, recorded in D1, is implemented (`routes/api/staff-roles.ts`, `role_change`). Once Access is in place, it needs the Access JWT on top of the Better Auth `admin` session.
3. Operations that sign with the server's keys stay out of the console, on `/relief` and the CLI as today.

### Order

- Step 2 goes in together with step 1. `/admin` already exists behind the app's login alone, so Access becomes a gate in front of it.

---

## 6. Multisig for the MPT Voucher Issuer (not implemented)

How vouchers are issued today (flags, face value, the redemption `Batch`, locking and clawback after expiry, the link to a box) and the testnet checks are in [tx/tokens.md](tx/tokens.md#vouchers-mpt); why the issuer account is separate from the donation box is in [architecture.md](architecture.md#vouchers-and-disaster-certificates). What remains is that the issuer key is one more wallet of the organizer's. Losing it stops redemption, clawback and locking. It is built together with mid-term #14, organizer multisig.

### A 2-of-3 issuer account

- The issuer's master key is disabled and its signer list (`SignerListSet`) holds the organizer's signing key and two staff wallets (2-of-3). Every issuer transaction then needs two signatures, including approving holders (`MPTokenAuthorize`), issuing `ECO_UKETORI` (`CredentialCreate`) and handing out vouchers (`Payment`). The daily ones are either delegated to one staff member with `DelegateSet` or run by two people. Delegating `Payment` lets one staff member also send the issuer's XRP (the funding): XLS-75 has no granular permission limiting the amount or asset.
- Before the master key is disabled, the issuer's regular key is removed (`SetRegularKey` without `RegularKey`). A regular key still signs anything alone after the master key is disabled, locking and clawback included. After setup, check that `account_info` shows no `RegularKey` on the issuer and that `lsfDisableMaster` is set.
- At the same time, read the issuer's existing delegations (`Delegate` entries in `account_objects`) and remove with `DelegateSet` any that are not meant to stay; otherwise one delegated staff member can still send those transactions alone.
- The organizer's signer is an account that signs with its own key. A signer account can sign only with its master key (if not disabled) or its regular key, and a multisignature cannot be part of another multisignature ([SignerList](https://xrpl.org/docs/references/protocol/ledger-data/ledger-entry-types/signerlist)). If mid-term #14 makes the box account a multisig with no master key, the box cannot sign for the issuer, and losing one staff key leaves the issuer short of two signatures. So the signer list holds a key the organizer keeps apart (a hardware wallet, for example), not the box account.
- What it guarantees: losing one key does not stop anything, and no one person can lock or claw back. The ledger enforces it.
- To check on testnet when it is built: one staff member's signature alone cannot lock or claw back; the issuer has no `RegularKey`; the organizer's key and one staff member's sign together. By the specifications, `MPTokenAuthorize` can be delegated (XLS-75 forbids delegating only `AccountSet`, `SetRegularKey`, `SignerListSet`, `DelegateSet`, `AccountDelete`, and `Batch` itself), and a `BatchSigners` entry can carry multisig `Signers` (XLS-56).

### Flags and features left out

- `tfMPTCanTrade`: no secondary market for vouchers. No amendment that lets the DEX trade MPTs is enabled on testnet or mainnet.
- `tfMPTCanEscrow`: vouchers have nothing to escrow for.
- `DomainID` (holding allowed by credentials automatically): SingleAssetVault is not enabled on testnet or mainnet. Once it is, it can replace the per-holder approvals (`allowHolderTx`).
- `TransferFee`: stays 0.

### Precedents and the law

Precedents on mainnet (flags read with `ledger_entry` `mpt_issuance`):

| Issuance                            | Flags                                        | What it shows                                                                             |
| ----------------------------------- | -------------------------------------------- | ----------------------------------------------------------------------------------------- |
| CERTCRYPT `CERT` (prepaid capacity) | 36 = `tfMPTRequireAuth` + `tfMPTCanTransfer` | A prepaid token that moves only between approved accounts. The issuer has a signer list   |
| Aviva Investors `AUS` (MMF shares)  | 68 = `tfMPTRequireAuth` + `tfMPTCanClawback` | Two-step holder approval (holder opts in, issuer approves). No holder-to-holder transfers |

An allow-list with transfers and a multisigned issuer is already in use for prepaid tokens. The MPT spec for holding allowed by credentials through `DomainID` (XLS-90) is still a draft.

Japan's Payment Services Act (articles read on e-Gov; applying them needs legal review):

- Prepaid payment instruments usable only within six months of issuance are outside the chapter on prepaid payment instruments (Act art. 4(ii), Order art. 4(2)). The issue screen defaults the expiry to six months ahead (`src/ui/organizer/OrganizerIssue.tsx`). Whether "issuance" means the day a voucher is handed out or the day the issuer issued it needs confirming.
- Those issued by the state or a local government are outside it too (Act art. 4(iii)). A municipality holding the issuer account is the lightest form under the law.
- Otherwise, when the unused balance on a record date exceeds the threshold, at least half of it must be deposited (Act art. 14).
- Refunds to holders are prohibited in principle (Act art. 20(5)). The redemption `Batch` is a settlement with shops; no refund to recipients is built, and clawback after expiry refunds nothing to recipients.

---

## 7. The Login Passkey and the Wallet (under consideration)

### Today

- Organizers and staff log in with a Better Auth passkey. Donors, residents and shops make a wallet without any account.
- The wallet key is derived on the device from a separate passkey's PRF ([security.md](security.md#wallet-keys-device-passkey)). An organizer holds two passkeys and passes biometrics twice.

No document says why they are separate. What the code shows:

- A wallet has to work without an account.
- Removing the login passkey on the account page, or leaving the site, keeps the wallet key (including the box's receiving account).
- The server does not learn which email address goes with which ledger address.

### Precedents

- Password managers (1Password, Bitwarden) wrap the vault key with the PRF of the login passkey, so one passkey both logs in and opens the key.
- Deriving the key straight from PRF ties one passkey to one key: no second passkey, no rotation, and deleting it loses the key unless there is a backup.

### Option: the login passkey's registration also makes the wallet

- In `@better-auth/passkey` 1.7.29, `registerPasskey` and `signIn.passkey` pass the caller's `extensions` through to `navigator.credentials`, and with `returnWebAuthnResponse` they return `clientExtensionResults`. The body sent to the server leaves `clientExtensionResults` out (`dist/client.mjs`), so the PRF output never reaches the server.
- The PRF input goes in through the browser-side `extensions`. Put in the registration options the server returns, its bytes break on the way through JSON. `@simplewebauthn/browser` 13.3.0 has no `prf` in its types, so the types need filling in.
- Registration passes `prf: { eval: { first: 'xrp-dev/prf/v1' } }`. The returned PRF does not derive the key: a random key is made and wrapped with the PRF. Today's `sealed` (`src/xrpl/wallet.ts`) holds one `credentialId` and one wrapped key, so it grows into a list of wrapped keys, one per passkey. Adding or replacing a login passkey then leaves the wallet unchanged. One biometric check gives both the login credential and the wallet.
- Today's path for making a wallet without an account stays.
- Before removing the last login passkey that wraps a wallet, and before leaving the site, a screen asks the user to confirm their backup.

Not checked yet:

- Whether Safari and iOS return the PRF result at registration. If not, one authentication right after registering gets it.
- Another device: the wrapped key lives only in the device's `localStorage` (`eco:wallet`), so a synced passkey cannot open it elsewhere. Making that work means choosing where the wrapped key lives; keeping it on the server would let the server link accounts and addresses (against the third reason above).

---

## 8. Board Posts from External Wallets (not implemented)

The board as it runs today (signature checks, badges, layout on narrow screens, the "more" button, the account check) is in [architecture.md](architecture.md#board-and-photos).

Accept posts from external wallets such as Xaman. The envelope shape and its check are in [tx/pseudo.md](tx/pseudo.md#how-xrpeco-uses-them). This waits for the owner's Xaman API key.

Posts stay off the ledger; the reasons are in [tx/pseudo.md](tx/pseudo.md#how-xrpeco-uses-them).

---

## 9. Reducing the Dependence on D1 (partly implemented)

D1 mixes ledger indexes that can be rebuilt, personal writes that cannot go on the ledger, locks that stop concurrent requests, and facts that could move to the ledger. Move only those facts to the ledger and IPFS, and make what stays checkable without trusting the server, with the `xrp-dev` (0.1.0-beta.0) already installed. A destination in the table below marked "Runs this way today" has moved.

### What `xrp-dev` offers

| Feature                                                                                | Today                                                                                             | Added use                                                                                                                                                                                                      |
| -------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `xrp-dev/client` (`PUBLIC_RPC_URLS` are readable from browsers on mainnet and testnet) | Ledger reads on the server and in screens                                                         | Let box pages and stamps read the ledger directly instead of the D1 index in more places (as in [architecture.md](architecture.md#index-and-browser-comparison))                                               |
| `xrp-dev/auth` (`verifyMessage`, `createChallenge`)                                    | Checking post (including the board list) and safety signatures, login, spending report signatures | None. Stamp pins need no signature (the server builds the content from the ledger, [tx/tokens.md](tx/tokens.md#hanko-stamps-on-ipfs))                                                                          |
| `xrp-dev/codec` (`decode`, `verifyTransaction`, `signerMatchesAccount`)                | Offline payments, x402, multisig                                                                  | Write the check for external-wallet envelopes (the shape without `TransactionType`) on top of these. `verifyProofTx` fixes the Memo to `loginMessage`, so it cannot check posts ([tx/pseudo.md](tx/pseudo.md)) |
| `xrp-dev/name`                                                                         | Unused                                                                                            | Not used: unique names assume a D1 table                                                                                                                                                                       |
| `xrp-dev/xahau`                                                                        | Unused                                                                                            | Transaction types if the long-term "rules on the ledger" item picks Xahau Hooks                                                                                                                                |

### Where each table goes

| Table                                                                                                            | Contents                                 | Destination                                                                                                                                                                                                                                                                                | What stays, and conditions                                                                                                                                                                                                                                                                                                                                                                                              |
| ---------------------------------------------------------------------------------------------------------------- | ---------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `campaign` (title, description, goal, deadline, region)                                                          | Box description                          | Pin the description JSON to IPFS and put `ipfs://<CID>` in the box DID's `URI`. Runs this way today (`boxDescriptionUri`, `src/campaign/ui/DidBadge.tsx`)                                                                                                                                  | D1 stays as the list and search index. The text exceeds 256 bytes                                                                                                                                                                                                                                                                                                                                                       |
| `campaign.releasedAt`, `triggerNote`                                                                             | The fact a Sonae pledge released         | An `ECO_KAIHO` credential from the verifier account to the box, read whether or not it was accepted (as the issuer's statement). Runs this way today; the release screens, the home list and MCP read it from the ledger ([tx/credentials.md](tx/credentials.md#pledge-release-eco_kaiho)) | The release is written to D1 first and the credential follows (the quake cron adds any that failed). D1 is used only to re-read until the credential lands and, when the ledger cannot be read, to mark a release "not confirmed". The hourly sweep never deletes `ECO_KAIHO`. The verifier account holds the reserve                                                                                                   |
| `campaign.fulfillment`                                                                                           | Sonae fulfillment                        | Stays                                                                                                                                                                                                                                                                                      | Until release moves to multiple attestors' signatures (ROADMAP mid-term #11)                                                                                                                                                                                                                                                                                                                                            |
| `campaign_update`, `campaign_payee`                                                                              | Spending reports, payee names            | Pin reports whose contents (text, payout hashes, photo hash) the box key signed to IPFS, and keep the CID (`campaign_update.cid`) and index in D1. Anyone checks the box's signature with `verifyMessage`. Runs this way today (`reportProofName`, `src/campaign/proofName.ts`)            | The text stays in D1 too. A cron at minute 30 of each hour (`crons/_reports.ts`) re-pins up to 5 reports a run whose pin failed, from the signature in D1. While there is no Pinata key, `cid` stays empty. `campaign_payee` has not moved                                                                                                                                                                              |
| `ledger_flow`, `rlusd_flow`, `campaign_ledger`                                                                   | Ledger index                             | Stay                                                                                                                                                                                                                                                                                       | Always rebuildable from the ledger; kept for list speed                                                                                                                                                                                                                                                                                                                                                                 |
| `match_escrow`                                                                                                   | Open units, and who got each fulfillment | The unit count on screen comes from the box's `account_tx` (`countMatchReleases`). Runs this way today                                                                                                                                                                                     | The table stays: its `escrow` primary key, written in one batch with `match_release`, is what stops one unit's fulfillment going to two donors (`routes/api/match.ts`)                                                                                                                                                                                                                                                  |
| `post`, `post_report`, `post_review`, `public_author`, `anpi`, `deletion`                                        | Personal writes                          | Stay; screens check signatures so the server need not be trusted                                                                                                                                                                                                                           | The ledger cannot delete                                                                                                                                                                                                                                                                                                                                                                                                |
| `used_challenge`, `server_signing`, `relief_reservation`, `relief_cosign`, `faucet_grant`                        | Locks against concurrent requests        | Stay                                                                                                                                                                                                                                                                                       | They must act before anything reaches the ledger. `relief_cosign` also records the requesting staff member (`createdBy`) and the one whose approval added the latest signature (`approvedBy`, empty while only the server has signed)                                                                                                                                                                                   |
| `staff_action`, `role_change`                                                                                    | Staff action records                     | Stay                                                                                                                                                                                                                                                                                       | `staff_action` records who ran a relief action that signs with a server key (`code`, `escrow`, `residence`, `revoke_proxy`, `topup`), written after the ledger answered (`src/relief/staffLog.ts`). `role_change` records each staff role change on `/admin`, in the same batch as the change (`src/user/staffRoles.ts`). Neither is updated or deleted, and neither has foreign keys (the record outlives the account) |
| `register_binding`                                                                                               | Mock resident register                   | The municipality's side in production                                                                                                                                                                                                                                                      | Not an xrpeco table                                                                                                                                                                                                                                                                                                                                                                                                     |
| `news`, `news_feed`, `push_subscription`, Better Auth tables (`user`, `session`, `account`, `passkey` and so on) | Official alerts, push targets, login     | Stay                                                                                                                                                                                                                                                                                       | Off-ledger by nature                                                                                                                                                                                                                                                                                                                                                                                                    |

---

## 10. Serializing Server-Signed Accounts, and the Origin Written to the Ledger (partly implemented)

### Serializing server-signed accounts

An account the server signs for reads its `Sequence` from the ledger on every send (`autofill`). Two requests using one account at the same time take the same `Sequence`, and one fails with `tefPAST_SEQ`. The protection differs by path.

| Account           | Paths that can run at once                                                                                                   | Protection today                                                                                                                                                                                                                                             |
| ----------------- | ---------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Faucet            | Concurrent grants                                                                                                            | A D1 reservation, and one retry only on `Sequence` contention (`isSequenceContention`, `src/xrpl/send.ts`)                                                                                                                                                   |
| Keeper            | Returning expired escrows (cron and the button) and the `CredentialDelete` of an ended proxy credential (`setUpProxyClaims`) | Returns share `CANCEL_SLOT`. The `CredentialDelete` is a single transaction, so it is retried once on contention                                                                                                                                             |
| Donors            | Escrows and top-ups for different households                                                                                 | On top of the per-resident reservation, `ESCROW_SLOT` is held while an escrow is locked (409 `escrow_busy` when taken). The budget check (`budgetLeftMicro`) then runs one request at a time. This slot also expires with the reservation window (2 minutes) |
| Proxy             | Claims for different households (no login needed)                                                                            | None                                                                                                                                                                                                                                                         |
| Verifier          | `quake` (filling in `ECO_KAIHO`) and the `verifier` sweep (`crons/periodic.ts`); paper-crane issuance; drill releases        | The two cron jobs run at different minutes (`quake` every 10 minutes, `verifier` at minute 5 of each hour). The paper-crane reservation is per box; nothing is per account                                                                                   |
| Resident register | Counter issuance and deletion, and the expiry cron                                                                           | A row per person only. The expiry cron sends at most 20 per run                                                                                                                                                                                              |
| Issuer (2-of-3)   | Requests waiting for a second signature                                                                                      | One request per account (`createCosign`). It reads before it writes, so two at once can both get in. A request that reached the ledger is closed even on a `tec` result                                                                                      |

Remaining:

1. The proxy and register accounts, and the verifier's paper-crane and drill sends, have nothing per account. Each sends a single transaction, so the keeper's single retry fits them. A path that sends several together does not retry (resending after the first one landed would duplicate it).
2. The one-request-per-account rule for second signatures needs a unique index or a reservation.
3. In production donors, the issuer and proxies sign with their own keys (section 4), so only the keeper and the verifier stay on the server.

### The origin written to the ledger

- Every URI written to the ledger comes from one canonical origin: the first entry of `AUTH_ORIGINS`, or the request URL when there is none (`siteOrigin`, `src/xrpl/issuerDid.ts`). The `URI` of relief credentials, the issuer DIDs and hanko stamp metadata go through it.
- URIs built in the browser use the same value. The server passes `siteHostsOf(env.AUTH_ORIGINS)` to the page and `siteHost` picks its first entry (the page's host when there is none). The voucher terms link (`src/ui/OrganizerPanel.tsx`, `src/ui/organizer/OrganizerIssue.tsx`) and the service endpoint of a box's DID (`src/campaign/ui/DidBadge.tsx`) go through it.
- Reading treats every host in `AUTH_ORIGINS` as this site, so URIs written under any listed host read ([maintenance.md](maintenance.md#host-names)).
- Only the origin in a signing challenge comes from the host the request arrived on ([tx/pseudo.md](tx/pseudo.md#how-xrpeco-uses-them)). That keeps a challenge issued on one host from being used on another, so it is not aligned with the canonical origin.
- Sending from a local run without `AUTH_ORIGINS` leaves a `localhost:<port>` URI on the ledger.

### The fee of an offline claim

- An offline payment raises its fee to 1,000 drops when the ledger is busy (`OFFLINE_FEE_CONGESTED`, `src/xrpl/offline.ts`).
- An offline proxy claim (`buildOfflineClaim`, `src/relief/offlineClaim.ts`) normally signs 15 drops per unit (525 drops for 35 units). When the congestion fee is chosen on the pay screen, it signs 28 drops per unit (980 drops for 35 units).
- The receiving side caps both at 1,000 drops (`OFFLINE_FEE_MAX_DROPS`). While the ledger's fee is above the signed fee, the QR does not get into the ledger ([problems.md](problems.md#functional-limits)).

---

## 11. The Cost of the Crons and Durable Objects (no change now)

### What runs today

- Scheduled work runs on 3 cron triggers. Workers Free allows 5 cron triggers per account, shared with any other Worker on the account ([Workers limits](https://developers.cloudflare.com/workers/platform/limits/)).
- `crons/relief.ts` runs every minute and returns escrows 60 seconds after their `CancelAfter` (`KEEPER_GRACE_SECONDS`). A run with nothing to return only asks the ledger for the open escrows of the 3 donor accounts and does not use D1.
- `crons/ledger.ts` runs every 2 minutes and sends at most 40 requests to the ledger per run (`TICK_REQUESTS`, `src/index/indexer.ts`). A Free Worker may send 50 subrequests per run. A box unchanged for an hour is read only every 10 minutes (`readDue`). For a gift sent from the app, `/api/ledger-touch` makes the next run read that box.
- `crons/periodic.ts` runs every 5 minutes and picks news, reports, health, quake, verifier, turn and the daily jobs by the minute ([maintenance.md](maintenance.md#scheduled-jobs-cronsts)).
- The crons write KV 168 times a day: 144 for health and 24 for turn (Free allows 1,000 a day, [KV limits](https://developers.cloudflare.com/kv/platform/limits/)).
- CPU time per run has not been measured. A Free cron run may use 10 ms.

### Why nothing changes now

- The largest repeated read is not a cron but the `/relief` screen. A visible tab reads `/api/relief-ledger` every 5 seconds (`LEDGER_POLL_MS`, `src/relief/ui/reliefView.ts`), and each read makes the server read three donor accounts' history and receipts from the ledger (`middleware/03.limits.ts`). A hidden tab does not read, and reads once when it is shown again (`src/relief/ui/useReliefLedger.ts`).
- A Durable Object holding an XRPL `subscribe` WebSocket would bring each gift to the screen as each ledger closes. But outgoing WebSockets do not hibernate ([Durable Object WebSockets](https://developers.cloudflare.com/durable-objects/best-practices/websockets/)). Billing counts the 128 MB the object is allocated, so a connection held all day costs 0.128 GB × 86,400 s, about 11,059 GB-s. Free allows 13,000 GB-s a day ([Durable Objects pricing](https://developers.cloudflare.com/durable-objects/platform/pricing/)).
- The WebSocket drops on every restart and deploy, and the transactions in between have to be read again with `account_tx`, so today's indexer code stays even with a DO.
- A new Durable Object class needs a migration, and deploys with `void deploy --atomic`.

### Next steps (smallest first)

1. Have `/api/ledger-touch` read that box at once (`ctx.waitUntil`) instead of waiting for the next cron. Gifts sent from the app then reach the totals at once, without a DO.
2. A Durable Object alarm or a shared cache. For returns, a DO alarm set to the earliest `CancelAfter` + 60 seconds replaces the per-minute cron (1,440 runs a day) with one wake per escrow; a sparse cron stays for escrows made outside the app. For `/relief` reads, one DO keeps the result of `readReliefGrants` for a few seconds and hands it out. Free allows 100,000 DO requests a day, and alarm invocations count.
