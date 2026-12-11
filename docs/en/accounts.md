# Accounts and keys

xrpeco has three kinds of "account":

- app accounts (Better Auth)
- users' wallets (device passkeys)
- the XRPL accounts the server holds

This page decides who holds each, how it is protected, and what changes when the app moves to `xrp.eco`. What a leaked secret allows is in [security.md](security.md#list-of-secrets); the procedures are in [maintenance.md](maintenance.md#runbooks).

## App accounts

- Passkeys are the only way in. On `/signup` you give an email address, a name and a passkey, and pass a Turnstile check; that creates the account. One account per email address (`PASSKEY_EMAIL_TAKEN`), and the address cannot be changed later. Email sign-up over HTTP is refused with `EMAIL_SIGN_UP_DISABLED`. There is no password and no recovery by email; only the local accounts the seed creates have passwords.
- The email address is confirmed only where `EMAIL_FROM` is set. Without it, `emailVerified` stays `false` and no mail is sent.
- The sign-up passkey is a built-in device passkey by default (`authenticatorAttachment: 'platform'` in `auth.ts`). Choosing "Another device / security key" on `/signup` registers a phone or USB key passkey instead. The rpID is the request's host name, so a passkey works only on the host where it was made.
- The sign-in passkey and the wallet passkey (named `xrpeco wallet`) are two different passkeys, and the OS lists both. Choosing the wallet passkey at sign-in is refused because no account is linked to it (`PASSKEY_NOT_FOUND`).
- Three roles: `user`, `staff` and `admin`. What each can do is in the "Roles and permissions" table below. An `admin` gives and removes `staff` on `/admin`; `admin` itself is given and removed directly in D1 ([maintenance.md](maintenance.md#assign-relief-staff)). "Your role" on `/account` shows the role and how many of other staff members' requests wait for this account's approval. An `admin` also sees a link to `/admin`. A staff account with a single passkey sees a warning in the passkey card.
- With a single passkey, the passkey card shows how to add a second. Sign in on another device (scanning a phone's QR code works too) and press "Add a passkey on this device" there.
- A lost device. "Other devices" on `/account` ends every session except this one (Better Auth's `revokeOtherSessions`, behind a confirmation dialog). A signed session cookie lasts up to 5 minutes more. Also remove that device's passkey in the passkey card and in the device's own settings (a website cannot remove it from the device's list). The wallet is separate from the session, so this does not remove it.
- Leaving a shared device. "Clear this browser" on `/account` and `/wallet` removes, after a confirmation dialog, everything this site keeps in the browser: the sign-in, localStorage and sessionStorage (wallet, outboxes, settings), Cache Storage, IndexedDB (fate's saved cache) and the service worker (which ends the push subscription). With a wallet on the device, the button stays off until "I have saved the wallet backup" is ticked. Passkeys stay in the OS or password manager, and the dialog says to delete them there.

The flows of sign-up, sign-in and email confirmation (`auth.ts`, `src/user/emailVerification.ts`).

```mermaid
sequenceDiagram
  actor U as User
  participant B as Browser (/signup and /login)
  participant A as Better Auth (/api/auth)
  participant T as Cloudflare Turnstile
  participant DB as D1
  participant M as Mail sending (only when EMAIL_FROM is set)
  alt Sign-up (/signup)
    U->>B: Enter a name and an email address and create a passkey (built-in by default)
    B->>A: /passkey/generate-register-options (name and email address in the context)
    A->>DB: Read whether a user has that email address (PASSKEY_EMAIL_TAKEN if so)
    A-->>B: The registration options
    B->>A: /passkey/verify-registration (with createSession and the Turnstile token)
    A->>T: siteverify (action is signup)
    alt The check does not pass
      A-->>B: 403, or 503 when Turnstile is unavailable (TURNSTILE_...)
    else It passes
      A->>DB: Create the user (emailVerified false) and the passkey, and create the session
      opt EMAIL_FROM is set
        A->>M: The confirmation link (valid for 1 hour, in the screen's language. The sign-up still holds if sending fails)
      end
      A-->>B: Registered, and signed in
    end
  else Sign-in (/login)
    U->>B: Authenticate with the passkey
    B->>A: /passkey/generate-authenticate-options
    B->>A: /passkey/verify-authentication
    A->>DB: Create the session (the cookie is cached for up to 5 minutes)
  end
  opt Email confirmation (when EMAIL_FROM is set)
    U->>A: Open the confirmation link (/verify-email)
    A->>DB: Set emailVerified to true (it is not used to sign in)
    Note over U,A: If it does not arrive, resend from /verify-email. Only the signed-in owner, one mail a minute per address
  end
```

The conditions under which deleting a passkey or the account is refused.

```mermaid
flowchart TD
  P["Delete one passkey on /account (/passkey/delete-passkey)"] --> L{"Counted in one statement, the user has two or more passkeys"}
  L -->|yes| R["Delete it"]
  L -->|no| E{"The named passkey still exists as this user's"}
  E -->|yes| X1["400 LAST_PASSKEY: add another passkey first"]
  E -->|no| X2["404 PASSKEY_NOT_FOUND"]
  A["Delete the account on /account (deleteUser)"] --> F{"The session is fresh (signed in with a passkey a moment ago)"}
  F -->|no| X3["Refuse: sign in again with the passkey"]
  F -->|yes| O{"The user owns a box that is not closed (ownsOpenDonationBox)"}
  O -->|yes| X4["400 OWNS_DONATION_BOX: close the box first. A closed box stays public"]
  O -->|no| H["Hand closed boxes over to closed-box-keeper, which nobody can sign in as (handOverClosedBoxes)"]
  H --> D["Delete the user. The trigger user_keeps_boxes stops deleting a user who still owns a box"]
```

### Roles and permissions

An `admin` can also do everything `staff` can. With email confirmation on (`EMAIL_FROM`), an account counts as neither `staff` nor `admin` until it confirms its email (`src/lib/staff.ts`).

| Action                                                                                                                                                                                  | Roles                                                                     |
| --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------- |
| Claiming on `/relief` (`claim`) and the expired-return (`cancel`)                                                                                                                       | Anyone (no sign-in)                                                       |
| `/account` (adding and removing passkeys, signing out other devices, deleting the account), opening a donation box (`/new`), box photos (`/api/campaign-photo`)                         | Any signed-in account                                                     |
| Pinning to IPFS (`POST /api/ipfs`)                                                                                                                                                      | Any signed-in account; with `EMAIL_FROM` set, the email must be confirmed |
| Issuing credentials, creating escrows, aftershock, top-up, claim codes and revoking a proxy credential on `/relief` (`POST /api/relief-ledger`), second approval (`/api/relief-cosign`) | `staff`, `admin`                                                          |
| Issuing the residence credential at the counter (`PUT /api/authority`), deciding board reports (`GET` and `PUT` on `/api/post-reports`)                                                 | `staff`, `admin`                                                          |
| Giving and removing `staff` (`/admin`, `/api/staff-roles`)                                                                                                                              | `admin` only                                                              |
| Demo maintenance (`refill`, `open-accounts`, `prod-seed` in `POST /api/relief-demo`; `prod-seed` with `undo` deletes D1 rows)                                                           | `admin` only                                                              |
| Better Auth's admin plugin API (`/api/auth/admin/*`: impersonation, setting a password, setting a role, banning, removing)                                                              | Nobody (404 over HTTP)                                                    |

### Rules for staff accounts

1. Keep at least two staff members, preferably three. The testnet issuer is a 2-of-3 multisig, so issuing a credential needs approval from two different staff members ([architecture.md](architecture.md#2-of-3-multisig-for-the-issuer)). A third keeps issuing going when one is away.
2. No shared accounts. The staff member who asked cannot approve their own request; one account used by two people makes that rule meaningless.
3. Each staff member registers two or more passkeys: one synced passkey and one on another device. There is no password and no email recovery, so losing every passkey locks the account for good.
4. Keep `admin` to one or two people. `admin` can give and remove staff and run demo maintenance, which is more than staff work needs. Giving and removing `admin` is a direct D1 update and leaves no row in `role_change`, so keep your own note of who got it and when.
5. Move a departing staff member back to `user` the same day with "Remove staff" on `/admin`. The change takes effect once the session cache (5 minutes) expires.
6. Staff email addresses must receive mail. With `EMAIL_FROM` set and email confirmation on, a staff member who has not confirmed is not treated as staff (`src/lib/staff.ts`). Have every staff member confirm before turning it on.

## Users' wallets

A wallet made with a passkey derives its key from the passkey's WebAuthn PRF. A wallet made from English words or imported keeps its secret on the device, encrypted with the same PRF. Neither reaches the server ([security.md](security.md#wallet-keys-device-passkey)). The passkey and the device storage are bound to the host name, so on another host only the backup opens it. The backup is Secret Numbers (8 groups of digits) for a wallet made with a passkey, the words for a wallet made from English words, and whatever was imported (Secret Numbers, family seed or English words) for an imported wallet. A box's receiving account is this wallet too.

## Keys the server holds

| Secret               | What it moves                                                                                                                 | Where the original lives                                                | Check before use                                                         |
| -------------------- | ----------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------- | ------------------------------------------------------------------------ |
| `RELIEF_DEMO_SEED`   | Every `/relief` demo account (donors, issuer, keeper, proxy, households), the resident register, and the three 2-of-3 signers | Only two places: the Cloudflare secret and the owner's password manager | `reliefWallet(seed, 'issuer')` in `src/demo/keys.ts` does not throw      |
| `XRPL_VERIFIER_SEED` | The verifier account. Issues crane credentials (`ECO_SENBAZURU`); listed in `xrp-ledger.toml`                                 | Same                                                                    | The derived address equals the `[[ACCOUNTS]]` entry in `xrp-ledger.toml` |
| `XRPL_FAUCET_SEED`   | The testnet faucet                                                                                                            | Same                                                                    | The faucet address's balance can be read                                 |
| `RLUSD_FAUCET_SEED`  | An account holding testnet RLUSD; `relief-accounts.ts --fund` hands it to the donors                                          | Only the owner's password manager (never in the Worker)                 | The derived address has a testnet RLUSD trust line with a balance        |

- Cloudflare secrets are write-only; their values cannot be read back. Keep exactly one copy of the original in the owner's password manager and build the local `.env` from it.
- Replacing `RELIEF_DEMO_SEED` changes every demo account and signer key. The issuer is already 2-of-3, so roll it back first with `--multisig --rollback --apply` ([demo/data.md](demo/data.md#make-the-issuer-2-of-3-once-only)).

### The 2-of-3 signers

| Signer            | Testnet demo                                                       | Real-world design                                                                                                                 |
| ----------------- | ------------------------------------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------- |
| `cosign-server`   | Derived from `RELIEF_DEMO_SEED`                                    | A secret of the xrpeco Worker                                                                                                     |
| `cosign-reviewer` | Same. When staff member B approves, the server signs with this key | Held by the reviewer on their own device. Approval passes a `Signer` made on that device in the body of `POST /api/relief-cosign` |
| `cosign-oracle`   | Same                                                               | Held by the oracle operator                                                                                                       |

The testnet issuer `rHdpvXnCaV2Wx55uLfBWJfscLQVnvoE7fu` has a 2-of-3 SignerList of these three signers, and its master key is disabled. All three keys still derive from `RELIEF_DEMO_SEED` and sit on the server, so the procedure takes two people but one party holds every key.

## Host names and accounts

Passkeys (both sign-in and wallet) and device storage are tied to the hostname (`xrp.eco`), and the host decides where `xrp-ledger.toml` lives ([maintenance.md](maintenance.md#host-names)).

| What                            | Rule                                                                                                                                                                                            |
| ------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Staff accounts                  | Passkey-only. An account from another host cannot sign in on `xrp.eco`, so an `admin` gives the role to an account made on `xrp.eco`. One email address holds one account and cannot be changed |
| Box organizers' accounts        | Likewise, only accounts made on `xrp.eco` sign in. There is no handover of boxes between accounts (not built)                                                                                   |
| Users' wallets                  | A wallet made on another host is restored on `xrp.eco` from its backup (Secret Numbers or the like)                                                                                             |
| The verifier account's `Domain` | The first host in `AUTH_ORIGINS` (`xrp.eco`). The hourly verifier sweep cron (`crons/_verifier.ts`) writes it with `AccountSet` (not sent by hand)                                              |
| The issuer's `Domain`           | Not set. The testnet issuer is already 2-of-3, so setting it needs two signatures, and the setup tool only co-signs credential deletions and the `AccountSet` that turns the master key back on |
| Server keys and signers         | Not bound to a host                                                                                                                                                                             |

WebAuthn Related Origin Requests might let another origin create passkeys with `xrp.eco` as the rpID. It cannot rescue existing passkeys with another rpID, and browser support has not been checked, so it is not used.
