# Account (`/account`)

Signed-in users manage their passkeys, close their own donation boxes and can leave the site. Journey: `account`.

## Sub-features

- `account-id`: an `Account ID` field (copy button) shows the signed-in user's id; an admin finds the account by this id on `/admin` to grant `staff` (`docs/maintenance.md`). Checked by the `account` journey against `/api/auth/get-session`.
- `account-admin`: a confirmed `admin` (seed `admin@xrp.eco`) sees **Manage staff roles** on the `StaffCard`, linking to `/admin`. `/admin` finds an account by id or email, **Make staff** / **Remove staff** change its role through `PUT /api/staff-roles`, and **Role changes** lists the newest 50 `role_change` rows. Staff get 404 on `/admin` and `403 admin_only` from `/api/staff-roles`; `/api/auth/admin/*` answers 404 to everyone over HTTP.
- `account-passkeys`: lists the user's passkeys; **Add a passkey on this device** adds one; **Remove** is disabled for the only passkey, and the server answers `400 LAST_PASSKEY` to a direct `POST /api/auth/passkey/delete-passkey` for it.
- `account-delete`: **Delete my account…** → **Yes, delete my account** ends the session and the account cannot sign in again (a fresh session is enough, no password).
- `account-blocked`: an account that owns an open donation box sees **Close your open donation boxes above first** instead of the delete button, and `POST /api/auth/delete-user` answers `400 OWNS_DONATION_BOX`. The `user_keeps_boxes` trigger also refuses any other user delete (admin, direct SQL) while boxes reference the user.
- `account-close-box`: **Your donation boxes** → **Close this box** closes a box whose account holds nothing above the reserve, no RLUSD and no escrow, read from the validated ledger (`src/campaign/close.ts`); otherwise `campaign.close` fails with `BOX_HAS_ESCROWS`, `BOX_HOLDS_XRP` or `BOX_HOLDS_RLUSD` (checked in that order) and the row shows the matching sentence, e.g. `The box account still holds XRP above its reserve. Pay it out or send it on, then close the box.`; the code itself is never on screen. A closed box shows **This box is closed** and no donate form; after every box is closed the organizer can delete the account and the box page stays.
- `account-sessions`: **Other devices** → **Sign out on all other devices** → **Sign them out** ends every other session; pages open elsewhere keep working for up to 5 minutes (`cookieCache`, `src/user/OtherDevices.tsx`). **Clear this browser…** is the same card as on `/wallet` (see [wallet.md](./wallet.md), `wallet-clear`).
- `account-closed-boxes-kept`: deleting the account hands its closed boxes to the `closed-box-keeper` user (`src/user/accountDeletion.ts`), so their pages and records outlive it.

## How to get to it (user POV)

Account menu (header) or the drawer → **Account**. Signed out, `/account` redirects to `/login?next=/account`.

## Driving it with Playwright

`… journeys.mjs "$BASE_URL" "$EVIDENCE_DIR" account`: passkey sign-up with a virtual authenticator, `Create wallet` on `/wallet`, then `/new` with only a title. The new box's account is the browser wallet's fresh address (`pages/new.tsx`), which nobody funded, so the ledger lets it close whatever testnet holds. Then `/account`: the last-passkey refusal, the open-box refusal (screen and `400 OWNS_DONATION_BOX`), the page in Japanese, a second authenticator (add, then remove one), `Close this box`, delete, a failed passkey sign-in, and the closed box page. The wallet signs with the first authenticator, so the box is opened before the swap. Proof: `one-passkey`, `owner-blocked`, `owner-ja`, `two-passkeys`, `box-closed`, `confirm-delete`, `closed-box-after-leaving`.

## Gotchas

- The delete needs a fresh session; a session older than Better Auth's `freshAge` gets `SESSION_EXPIRED` and the page asks the user to sign in again.
- Adding a passkey with a session older than `freshAge` gets `403 SESSION_NOT_FRESH` (`auth.ts`); the page shows it as a passkey failure, not a delete refusal.
- With email confirmation on, an unverified user sees `Your email address is not confirmed yet, so pinning records to IPFS is unavailable.` with a **Confirm it** link to `/verify-email?next=/account` at the top of the page.
- Accounts with the `admin` or `staff` role see a `StaffCard`, even before email confirmation lets them act; with one passkey they also get `A staff account needs a second passkey on another device…`. Any account with a single passkey sees the tip `One passkey only: losing this device locks you out.`
- Passkey rows are the `<li>` items that contain a **Remove this passkey** button; the page's other `<li>`s are the owned boxes.
- The seeded boxes cannot close on today's testnet: their accounts hold gifts or escrows (`BOX_HOLDS_XRP` / `BOX_HAS_ESCROWS`). Closing a seeded box only works on an instance whose seed wallets were never funded.
- Opening a box needs the Turnstile-gated sign-up and a PRF wallet in the same context; each run leaves one closed box (owned by `closed-box-keeper`) in the scratch D1, which `down` throws away.
