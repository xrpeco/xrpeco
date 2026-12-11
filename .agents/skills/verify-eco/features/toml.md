# Domain TOML

`/.well-known/xrp-ledger.toml` lists only the accounts xrp.eco itself operates: the verifier (from `XRPL_VERIFIER_SEED`), which issues `ECO_SENBAZURU` and `ECO_KAIHO`, plus the testnet faucet (from `XRPL_FAUCET_SEED`, never on mainnet). Donation boxes are not listed: each belongs to its organizer (`src/xrpl/domainToml.ts`).

## Sub-features

- `toml-serve` returns 200 with `content-type: application/toml; charset=utf-8`, `access-control-allow-origin: *` (`middleware/02.cors.ts`), `cache-control: public, max-age=300` and an `etag`; a repeat request with `If-None-Match` gets 304 (`middleware/03.limits.ts`).
- `toml-accounts` gives one `[[ACCOUNTS]]` entry for the verifier (`address`, `network` = `"testnet"` or `"main"` from `XRPL_NETWORK`, `desc` = `xrpeco verifier: …`) and, on testnet when `XRPL_FAUCET_SEED` is set, a second `[[ACCOUNTS]]` entry for the faucet, after a one-line comment saying boxes are not listed. No `[METADATA]` section and no `/c/<id>` lines.

## How to get to it (user POV)

- Explorers and wallets fetch it. A person opens the URL directly.

## Driving it with curl

Preconditions: `$V doctor` healthy.

- **Fetch.** Run `curl -sD - "$BASE_URL/.well-known/xrp-ledger.toml" > "$EVIDENCE_DIR/toml/response.txt"` (or `… journeys.mjs … toml`). Result: the headers above, 1–2 `[[ACCOUNTS]]` entries on testnet (verifier + optional faucet) whose verifier `desc` starts `xrpeco verifier`, and no `/c/` line.
- **Second view.** Compare the address with the verifier on `/api/senbazuru?campaign=amakusa-meals` (`verifier`).
- **Domain loop (deployed only).** The hourly verifier sweep points the verifier's `account_info` `Domain` at the host of the first `AUTH_ORIGINS` entry (`xrp.eco` in production) and its DID `URI` at `/did/<address>` (`src/xrpl/verifierSweep.ts`); the issuer DID routes are driven in [tx-redesign.md](./tx-redesign.md).

## Gotchas

- The response is cached in the Workers cache for 5 minutes.
- Boxes are never listed, so a box whose `Domain` is `xrp.eco`, the request's host or any `AUTH_ORIGINS` host shows as not verified: `src/xrpl/domainCheck.ts` builds this same toml in-process for all of them instead of fetching it.
