# Prompts to build research notes (.md) on XRP, XRPL, Xahau and Evernode

How to use: make a folder `research/` in your project. Run Prompt 0 once, then one topic
prompt at a time. Each prompt writes ONE .md file. Re-run Prompt 6 every few weeks to refresh.

---

## Prompt 0: rules for every research file (run first, or put in CLAUDE.md)

```
You are building research notes in research/. Rules for every file:
1. Primary sources first, in this order: the source code (GitHub), the official docs, the
   official standards/specs, then official announcements. Blogs, news and social posts only as
   "context", never as proof.
2. Every fact gets a source link and the date you checked it. Every number gets a date.
3. Tag every claim: [VERIFIED: link] if you read it in a primary source, [UNVERIFIED] if not.
   Never present an unverified claim as fact. "Not found" is an acceptable answer.
4. Separate "live on mainnet", "voting / pending", "proposed / in a draft or open PR" and
   "rumour". Most mistakes come from mixing these.
5. No price predictions, no investment advice. Market data only with source and timestamp.
6. Each file starts with: title, "last checked: <date>", a 5-line summary, then sections, then
   "Open questions" and "Sources" at the end.
7. Keep sentences short. Use tables for lists of features, fields or amendments.
8. If a website blocks you (403, 429, CAPTCHA), stop using that site and note it. Do not work
   around it.
Primary sources:
- XRPL: https://xrpl.org/docs , https://github.com/XRPLF/rippled ,
  https://github.com/XRPLF/XRPL-Standards
- Xahau: https://docs.xahau.network , https://github.com/Xahau/xahaud ,
  https://xahau.network/roadmap/
- Evernode: https://docs.evernode.org , https://github.com/EvernodeXRPL
```

---

## Prompt 1: research/xrpl-core.md

```
Using the Prompt 0 rules, write research/xrpl-core.md: how the XRP Ledger works, for a
developer. Cover: accounts and reserves (check the CURRENT reserve values on xrpl.org, with
date), transaction lifecycle and result codes (tes/tec/tef/tel/tem and what each class means
for fees and finality), consensus and validators/UNL, fees, trust lines and issued tokens,
escrow, payment channels, checks, the DEX and AMM, NFTs, multi-signing, tickets.
For each feature: one paragraph, the main transaction types, and one common mistake.
End with "Open questions" and "Sources".
```

## Prompt 2: research/xrpl-amendments-and-standards.md

```
Using the Prompt 0 rules, write research/xrpl-amendments-and-standards.md. Build a table of
amendments: name, what it does, status (enabled on mainnet / has majority / voting / not yet
in a release), source. Get status from the rippled source and xrpl.org's known-amendments
page, with the date checked. Then a table of the XLS standards relevant to my project
[e.g. tokens, escrow, credentials, lending], with links into XRPLF/XRPL-Standards and their
status. Mark anything you could not confirm as [UNVERIFIED].
```

## Prompt 3: research/xrp-asset.md

```
Using the Prompt 0 rules, write research/xrp-asset.md: XRP as an asset. Cover: total supply and
how it is destroyed (fees), escrowed supply and how it is released (with source), reserve
requirements, how XRP moves between exchanges and the ledger, stablecoins on the XRPL (e.g.
RLUSD: issuer account, what features its issuer has enabled, where it is and is not available),
and the main regulated/business uses. Numbers only with source and date. No price talk.
```

## Prompt 4: research/xahau.md

```
Using the Prompt 0 rules, write research/xahau.md: the Xahau network. Cover: how it relates to
the XRPL (shared code origin, what is different), Hooks (smart contracts in WASM attached to
accounts: what they can and cannot do, host functions, state, emitted transactions, guards and
fees), Import / burn-to-mint from the XRPL, Balance Rewards, governance, URITokens, and the
amendments that are enabled vs pending (read them from https://github.com/Xahau/xahaud and the
roadmap, with dates). Add a section "Hooks for my project" with 3 hook ideas, each with the
host functions it would use and one risk. Mark open pull requests as "proposed", not "live".
```

## Prompt 5: research/evernode.md

```
Using the Prompt 0 rules, write research/evernode.md: Evernode. Cover: what it is (hosting for
HotPocket dApps), how hosts and tenants work, how leases and payments settle on Xahau, the
HotPocket contract model (consensus between nodes, state, clients), the developer tools
(from https://docs.evernode.org and https://github.com/EvernodeXRPL), costs, and limits.
Add "How Evernode could help my project" with 2 ideas and their risks.
```

## Prompt 6: refresh and fact-check (run every few weeks)

```
Re-check every file in research/. For each claim tagged [VERIFIED], open the source again and
confirm it still says the same thing; update dates. For each [UNVERIFIED] claim, try once more
to find a primary source. Add a "Changes since last check" section at the top of each file.
Do NOT delete old information silently: if something changed, keep a dated line saying what it
was and what it is now. Then list the 5 most important changes across all files.
```

## Prompt 7: turn research into decisions

```
Read all of research/. For my project [xrp.eco: describe in one line], write
research/decisions.md: which XRPL / Xahau / Evernode features we rely on, the status of each
(live / pending / proposed), what breaks if a pending one does not activate, and the 3 biggest
risks with how we would test each on testnet. Only use claims tagged [VERIFIED].
```
