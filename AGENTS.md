# Tools

- **fate:** before working on it, read only the relevant docs in `node_modules/react-fate/docs/`, starting with `index.md`.
- **Vite+ (`vp`):** docs are in `node_modules/vite-plus/docs`; `vp help` lists the commands. `vp <name>` is a built-in and `vp run <name>` is a `package.json` script, so `vp dev` and `vp run dev` can differ: when the project defines the script, use `vp run`.
- **Scripts:** run TypeScript files with `vpx <file>`; do not add `tsx` or `ts-node`.
- **xrpeco MCP:** `.omp/mcp.json` and `.agents/plugins/xrpeco-mcp/` connect to the deployed app's read-only MCP server (`https://xrp.eco/mcp`, testnet). For step 4's ledger evidence, `verify_tx` returns a hash's `validated`, result, type and parties in one call; `relief_status`, `find_campaigns` and `get_campaign` show what production serves. It reads production only, so it is never evidence for an undeployed change: for a local instance, POST JSON-RPC to `<BASE_URL>/mcp` (verify-eco prints `BASE_URL`). The tools live in `src/agent/tools.ts` (`mcpTools`) and `routes/mcp.ts`, tested in `src/agent/__tests__/mcpRoute.test.ts`.

# xrpeco

## Reading order and sources of truth

- Read this file, then only the `docs/*` files that match the task. [README.md](README.md#documentation) lists every entry point.
- Intent (what to build) lives in `docs/`, `DESIGN.md` and `ROADMAP.md` (with disaster/crisis & flood design in `docs/emergency.md`, and hackathon-only notes in `docs/hackathon.md`). Runtime facts (commands, defaults, dependencies) live in code: `package.json`, `env.ts`, `void.config.ts`, `vite.config.ts`. When they disagree, fix the doc to match the code; if the intent itself looks wrong, record it in `docs/problems.md`.
- Only a human adds or removes requirements in `docs/requirements.md`. Correcting a factual mismatch is the one exception.
- `docs/` describes the current state only: no dates, no history, no notes about which doc changed. Never put the same table in two places; link instead.
- Bilingual sync (follow `.agents/skills/doc-sync/SKILL.md` whenever editing docs):
  - `README.md` and `ROADMAP.md` (English) are canonical; `README-ja.md` and `ROADMAP-ja.md` are their Japanese mirrors.
  - `docs/**/*.md` (Japanese) is canonical; `docs/en/**/*.md` is its English mirror at the same path.
  - Update the mirror in the same commit and run `vp run docs:paths` plus `vpx .agents/skills/doc-sync/scripts/check-sync.ts`.
- Research notes on XRPL, Xahau and Evernode live in `research/`. They are dated; their rules, primary sources and workflow are in `research/README.md`. When a finding changes the app, `docs/` records only the resulting state.
- Commands, parallel work with jj and pre-ship checks live in [README.md](README.md#working-on-the-code).

## Standing rules

1. **Testnet by default.** Mainnet only when the owner says so in the current chat.
2. **No invented facts.** For anything about the XRPL protocol (transaction fields, error codes, amendments, reserves, fees), check xrpl.org or the rippled source first and say where it came from. If you cannot check it, say "unverified" and ask.
3. **No secrets in code, logs, commits or chat.** Use environment variables. If you see a secret, stop and tell the owner.
4. **Push, deploy, mainnet transactions and public posts need the owner's explicit OK in the current chat.** Commit locally otherwise.
5. **A blocked command stays blocked.** If a command, tool, hook or rate limit stops you, say so; do not retry the same thing another way.
6. **Logs are append-only.** Never rewrite an old log line; add a dated correction line.
7. **Small changes.** One logical change per commit, with a clear message.

## How to work on a task

Run the phases in order for every non-trivial task.

1. **Read, no edits.** Restate the task in one sentence with a testable definition of done. Read the files, docs and on-ledger objects it touches and list them. List what you could not read or check: those are open questions, not assumptions.
2. **Plan.** State the goal, the files you expect to touch, how each step will be tested, and the riskiest step with how you will check it first. For a task with three or more steps, list the steps. For anything that moves funds, write the expected ledger result (transaction type, result code, balances before and after) before running it. Wait for the owner's OK if the plan touches money, mainnet, user data or deletes anything.
3. **Build one step at a time.** After each step run a test or quick check and show the output. If a step fails twice the same way, stop and explain instead of trying random fixes.
4. **Verify with evidence.** Never report a step as "done" on its own. Back each one with what you observed: the command and its result (for example `vp test` → `950 passed`) with its exit code, a testnet transaction hash with its `TransactionResult`, an HTTP status from the real endpoint, or a screenshot path. Capture an exit code right after the command, never through a pipe. After the last edit, run the narrowest checks that cover the change (`vp check`, the affected tests, `vp run hono:smoke` for routes), plus every edge case the request names. For ledger behavior, look the transaction up on testnet (`tx` or `account_objects`) and check the result and balances, not just that the library returned no error. Label anything you did not observe as an assumption. If a check fails, fix the cause and run it again; never hand over a failing check.
5. **Attack your own work.** Review it as a hostile reviewer: wrong inputs, missing trust lines, unfunded or deleted accounts, reserve limits, a second user doing the same thing at once, expired escrows, a malicious caller. For each claim you are about to make (comments, README, slides, video), ask how it could be wrong and check the source; downgrade what you cannot prove to "untested". Fix what you find, then repeat step 4.
6. **Report briefly.** End with: status (done / partial / blocked / needs review), changed files or commits, the evidence for each item, each claim made to users marked "verified (source)" or "unverified", blockers, any decision left to the owner, and the next smallest step. Do not narrate the process.

## Sub-agents and parallel tasks

- Give each one a narrow goal and the files to read, and require the same report from each.
- A sub-agent that returns without evidence is not done: ask again for the evidence.
- Re-check any sub-agent claim that would change a decision against its source.

## Public-facing text (slides, video, posts, README)

- Every number and every "safe", "guaranteed" or "cannot" needs a source or a test.
- Prefer "on testnet we showed X (tx hash)" over "X always works".
- Write short plain sentences, then read them once as a judge looking for a mistake.
