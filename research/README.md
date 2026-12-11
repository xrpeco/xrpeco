# Research notes

Notes on XRP, the XRP Ledger, Xahau and Evernode, written by the prompts in [prompts.md](prompts.md). Unlike `docs/`, which holds only the current state of xrp.eco, every file here is dated and keeps what changed.

| File                                                                 | Prompt | What it answers                                                                   |
| -------------------------------------------------------------------- | ------ | --------------------------------------------------------------------------------- |
| [xrpl-core.md](xrpl-core.md)                                         | 1      | How the ledger works, and which feature fits which job (attestation, data, funds) |
| [xrpl-amendments-and-standards.md](xrpl-amendments-and-standards.md) | 2      | Which amendments are live on mainnet and testnet, and the XLS standards we touch  |
| [xrp-asset.md](xrp-asset.md)                                         | 3      | XRP supply, reserves, RLUSD and its issuer's powers                               |
| [xahau.md](xahau.md)                                                 | 4      | Xahau and Hooks, with hook ideas for xrp.eco                                      |
| [evernode.md](evernode.md)                                           | 5      | Evernode, with ideas for logic that should not sit with one operator              |
| [decisions.md](decisions.md)                                         | 7      | What xrp.eco relies on, and the risks to test on testnet                          |

## Rules (Prompt 0)

1. Primary sources first: source code, official docs, XLS standards, official announcements. Blogs and news are context, never proof. A live ledger read (JSON-RPC) counts as a primary source; cite the call and the ledger index.
2. Every fact gets a source link and the date checked. Every number gets a date.
3. Tag every claim `[VERIFIED: link]` or `[UNVERIFIED]`. "Not found" is an acceptable answer.
4. Keep "live on mainnet", "voting / pending", "proposed" and "rumour" apart.
5. No price predictions and no investment advice.
6. Each file starts with a title, `last checked: <date>` and a 5-line summary, and ends with "Open questions" and "Sources".
7. Short sentences; tables for lists.
8. A site that blocks (403, 429, CAPTCHA) is dropped and noted, never worked around.

Primary sources:

- XRPL: <https://xrpl.org/docs>, <https://github.com/XRPLF/rippled>, <https://github.com/XRPLF/XRPL-Standards>
- Xahau: <https://docs.xahau.network>, <https://github.com/Xahau/xahaud>, <https://xahau.network/roadmap/>
- Evernode: <https://docs.evernode.org>, <https://github.com/EvernodeXRPL>

## Keeping them current

- Run Prompt 6 of [prompts.md](prompts.md) every few weeks, and before a mainnet release. It re-opens every `[VERIFIED]` source and adds "Changes since last check" at the top of each file.
- A finding that changes the app goes into the code and `docs/`, in the present tense; the dated note stays here.
- `decisions.md` uses only `[VERIFIED]` claims. Re-run Prompt 7 after Prompt 6.
